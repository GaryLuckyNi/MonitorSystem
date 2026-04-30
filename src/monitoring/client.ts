import type { App } from 'vue';

type StackFrame = {
  functionName: string;
  source: string;
  line: number;
  column: number;
};

type Breadcrumb = {
  type: string;
  category: string;
  message: string;
  level: 'info' | 'warning' | 'error';
  timestamp: string;
  metadata?: Record<string, string | number | boolean | null>;
};

type MonitoringClientOptions = {
  dsn: string;
  appName: string;
  release: string;
  projectId: string;
  environment: string;
  ingestKey?: string;
};

function parseStack(stack?: string): StackFrame[] {
  if (!stack) {
    return [];
  }

  return stack
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.startsWith('at '))
    .map((line) => {
      const matched =
        line.match(/^at (.+) \((.+):(\d+):(\d+)\)$/) ||
        line.match(/^at (.+):(\d+):(\d+)$/);

      if (!matched) {
        return null;
      }

      if (matched.length === 5) {
        return {
          functionName: matched[1],
          source: matched[2],
          line: Number(matched[3]),
          column: Number(matched[4]),
        };
      }

      return {
        functionName: 'anonymous',
        source: matched[1],
        line: Number(matched[2]),
        column: Number(matched[3]),
      };
    })
    .filter(Boolean) as StackFrame[];
}

export function createMonitoringClient(options: MonitoringClientOptions) {
  const breadcrumbs: Breadcrumb[] = [];

  function pushBreadcrumb(breadcrumb: Breadcrumb) {
    breadcrumbs.push(breadcrumb);
    if (breadcrumbs.length > 20) {
      breadcrumbs.shift();
    }
  }

  function snapshotBreadcrumbs() {
    return breadcrumbs.slice(-10);
  }

  async function report(payload: { type: string; message: string; stack?: string }) {
    const body = {
      ...payload,
      stackFrames: parseStack(payload.stack),
      breadcrumbs: snapshotBreadcrumbs(),
      pageUrl: window.location.href,
      userAgent: navigator.userAgent,
      appName: options.appName,
      release: options.release,
      projectId: options.projectId,
      environment: options.environment,
      createdAt: new Date().toISOString(),
    };

    try {
      await fetch(`${options.dsn}/api/errors/report`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Monitor-Project': options.projectId,
          ...(options.ingestKey ? { 'X-Monitor-Key': options.ingestKey } : {}),
        },
        body: JSON.stringify(body),
      });
    } catch (error) {
      console.error('监控上报失败', error);
    }
  }

  function install(app: App) {
    pushBreadcrumb({
      type: 'navigation',
      category: 'app.lifecycle',
      message: `page load: ${window.location.pathname}`,
      level: 'info',
      timestamp: new Date().toISOString(),
      metadata: {
        href: window.location.href,
      },
    });

    document.addEventListener(
      'click',
      (event) => {
        const target = event.target instanceof HTMLElement ? event.target : null;
        if (!target) {
          return;
        }

        const clickable = target.closest('button, a, input, [data-breadcrumb]');
        if (!clickable) {
          return;
        }

        const text =
          clickable.textContent?.trim()?.slice(0, 80) || clickable.getAttribute('aria-label') || 'unknown';

        pushBreadcrumb({
          type: 'ui.click',
          category: 'user.action',
          message: `clicked ${clickable.tagName.toLowerCase()}: ${text}`,
          level: 'info',
          timestamp: new Date().toISOString(),
          metadata: {
            tagName: clickable.tagName.toLowerCase(),
          },
        });
      },
      true,
    );

    const originalFetch = window.fetch.bind(window);
    window.fetch = async (...args) => {
      const [resource, init] = args;
      const method = init?.method || 'GET';
      const url = typeof resource === 'string' ? resource : resource instanceof Request ? resource.url : String(resource);

      pushBreadcrumb({
        type: 'http',
        category: 'network',
        message: `${method.toUpperCase()} ${url}`,
        level: 'info',
        timestamp: new Date().toISOString(),
      });

      try {
        const response = await originalFetch(...args);

        if (!response.ok) {
          pushBreadcrumb({
            type: 'http',
            category: 'network',
            message: `${method.toUpperCase()} ${url} -> ${response.status}`,
            level: 'warning',
            timestamp: new Date().toISOString(),
          });
        }

        return response;
      } catch (error) {
        pushBreadcrumb({
          type: 'http',
          category: 'network',
          message: `${method.toUpperCase()} ${url} failed`,
          level: 'error',
          timestamp: new Date().toISOString(),
        });
        throw error;
      }
    };

    window.addEventListener('error', (event) => {
      report({
        type: 'js_error',
        message: event.message,
        stack: event.error?.stack,
      });
    });

    window.addEventListener('unhandledrejection', (event) => {
      const reason = event.reason instanceof Error ? event.reason : new Error(String(event.reason));

      report({
        type: 'unhandledrejection',
        message: reason.message,
        stack: reason.stack,
      });
    });

    app.config.errorHandler = (error, instance, info) => {
      const vueError = error instanceof Error ? error : new Error(String(error));

      report({
        type: 'vue_error',
        message: `${vueError.message} | ${info}`,
        stack: vueError.stack,
      });

      console.error('Vue error captured from instance', instance, info);
    };
  }

  return {
    install,
    report,
    addBreadcrumb: pushBreadcrumb,
  };
}
