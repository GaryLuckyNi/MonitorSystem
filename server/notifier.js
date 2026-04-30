import crypto from 'node:crypto';

function buildWecomMarkdown(alert, group, action) {
  return {
    msgtype: 'markdown',
    markdown: {
      content: [
        `## 错误监控${action === 'resolved' ? '恢复通知' : '告警通知'}`,
        `- 项目：${group.projectId}`,
        `- 环境：${group.environment}`,
        `- 分组：${group.message}`,
        `- 状态：${group.status}`,
        `- 等级：${alert.level}`,
        `- 次数：${group.occurrenceCount}`,
        `- 最近版本：${group.release}`,
      ].join('\n'),
    },
  };
}

export function createNotifier(config, database) {
  const provider = config.notifier.provider;
  const channel = provider === 'wecom' ? 'wecom-bot' : provider;

  async function deliver(payload) {
    if (provider === 'console') {
      console.log('[alert-notifier]', JSON.stringify(payload));
      return { ok: true, provider };
    }

    if (provider === 'wecom' && config.notifier.wecomBotWebhook) {
      const response = await fetch(config.notifier.wecomBotWebhook, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      return {
        ok: response.ok,
        provider,
        status: response.status,
        body: await response.text(),
      };
    }

    if (provider === 'webhook' && config.notifier.webhookUrl) {
      const response = await fetch(config.notifier.webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      return {
        ok: response.ok,
        provider,
        status: response.status,
        body: await response.text(),
      };
    }

    return { ok: false, provider, body: 'notifier is not configured' };
  }

  async function record(alert, requestBody, result) {
    database.recordNotification({
      id: `ntf_${crypto.randomUUID()}`,
      alertId: alert.id,
      channel,
      status: result.ok ? 'sent' : 'failed',
      requestBody,
      responseBody: result,
      createdAt: new Date().toISOString(),
    });
  }

  async function notifyOpened(alert, group) {
    const requestBody =
      provider === 'wecom'
        ? buildWecomMarkdown(alert, group, 'opened')
        : {
            type: 'alert.opened',
            alert,
            group,
          };

    const result = await deliver(requestBody);
    await record(alert, requestBody, result);
  }

  async function notifyResolved(alert, group) {
    const requestBody =
      provider === 'wecom'
        ? buildWecomMarkdown(alert, group, 'resolved')
        : {
            type: 'alert.resolved',
            alert,
            group,
          };

    const result = await deliver(requestBody);
    await record(alert, requestBody, result);
  }

  return {
    provider,
    notifyOpened,
    notifyResolved,
  };
}
