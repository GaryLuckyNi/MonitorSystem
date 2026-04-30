export type Breadcrumb = {
  type: string;
  category: string;
  message: string;
  level: 'info' | 'warning' | 'error';
  timestamp: string;
  metadata?: Record<string, string | number | boolean | null>;
};

export type ErrorReport = {
  id: string;
  groupId: string;
  projectId: string;
  environment: string;
  type: string;
  message: string;
  createdAt: string;
  release: string;
  breadcrumbs?: Breadcrumb[];
};

export type ErrorGroup = {
  id: string;
  fingerprint: string;
  projectId: string;
  environment: string;
  type: string;
  message: string;
  release: string;
  status: string;
  owner?: string;
  alertLevel?: string;
  firstSeenAt: string;
  lastSeenAt: string;
  occurrenceCount: number;
};

export type AlertItem = {
  id: string;
  groupId: string;
  projectId: string;
  environment: string;
  level: string;
  status: string;
  message: string;
  createdAt: string;
  resolvedAt?: string | null;
};

export type ReleaseItem = {
  releaseKey: string;
  projectId: string;
  environment: string;
  release: string;
  uploadedAt: string;
  artifactCount: number;
};

export type ResolvedFrame = {
  functionName: string;
  source: string;
  line: number;
  column: number;
  originalSource?: string | null;
  originalLine?: number | null;
  originalColumn?: number | null;
  snippet?: string[];
};

export type ResolutionResult = {
  event: ErrorReport & {
    stackFrames: ResolvedFrame[];
  };
};

export type PaginationMeta = {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
};

export type DashboardSummary = {
  metrics: {
    totalGroups: number;
    openGroups: number;
    openAlerts: number;
    criticalAlerts: number;
    releases: number;
    events24h: number;
  };
  recentAlerts: AlertItem[];
  recentGroups: ErrorGroup[];
  recentReleases: ReleaseItem[];
};
