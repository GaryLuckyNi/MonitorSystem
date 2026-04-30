/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_MONITOR_SERVER: string
  readonly VITE_APP_RELEASE: string
  readonly VITE_MONITOR_PROJECT_ID: string
  readonly VITE_MONITOR_ENVIRONMENT: string
  readonly VITE_MONITOR_INGEST_KEY: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
