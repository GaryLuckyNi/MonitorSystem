import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Plugin } from 'vite';

type UploadSourcemapPluginOptions = {
  release: string;
  serverOrigin: string;
  projectId: string;
  environment: string;
  uploadToken?: string;
};

async function collectFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = await Promise.all(
    entries.map(async (entry) => {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        return collectFiles(fullPath);
      }

      return [fullPath];
    }),
  );

  return files.flat();
}

export function uploadSourcemapPlugin(options: UploadSourcemapPluginOptions): Plugin {
  return {
    name: 'upload-sourcemap-plugin',
    apply: 'build',
    async closeBundle() {
      const distDir = path.resolve(process.cwd(), 'dist');
      const files = await collectFiles(distDir);
      const jsFiles = files.filter((file) => file.endsWith('.js'));

      const artifacts = await Promise.all(
        jsFiles.map(async (jsFile) => {
          const mapFile = `${jsFile}.map`;
          const relativeJsFile = path.relative(distDir, jsFile).replaceAll(path.sep, '/');
          const relativeMapFile = path.relative(distDir, mapFile).replaceAll(path.sep, '/');

          const [bundleContent, sourcemapContent] = await Promise.all([
            readFile(jsFile),
            readFile(mapFile),
          ]);

          return {
            file: relativeJsFile,
            minifiedUrl: `/${relativeJsFile}`,
            mapFileName: relativeMapFile,
            codeFileName: relativeJsFile,
            bundleBase64: bundleContent.toString('base64'),
            sourcemapBase64: sourcemapContent.toString('base64'),
          };
        }),
      );

      if (artifacts.length === 0) {
        return;
      }

      const response = await fetch(`${options.serverOrigin}/api/releases/${options.release}/artifacts`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Monitor-Project': options.projectId,
          ...(options.uploadToken ? { 'X-Monitor-Token': options.uploadToken } : {}),
        },
        body: JSON.stringify({
          release: options.release,
          projectId: options.projectId,
          environment: options.environment,
          artifacts,
        }),
      });

      if (!response.ok) {
        throw new Error(`Sourcemap upload failed with status ${response.status}`);
      }
    },
  };
}
