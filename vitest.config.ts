import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { defineConfig, coverageConfigDefaults } from "vitest/config";

type ExportTarget = string | { import?: string, default?: string };

type WorkspacePackageJson = {
  name: string
  exports?: Record<string, ExportTarget>
};

function resolveExportSource(pkgDir: string, target: ExportTarget | undefined): string {
  const importPath = typeof target === "string" ? target : (target?.import ?? target?.default);
  if (importPath && importPath.startsWith("./dist/") && importPath.endsWith(".js")) {
    const srcRelative = `src/${importPath.slice("./dist/".length, -".js".length)}.ts`;
    return resolve(pkgDir, srcRelative);
  }
  return resolve(pkgDir, "src/index.ts");
}

function createWorkspaceAliases(): Array<{ find: string, replacement: string }> {
  const packagesDir = resolve(import.meta.dirname, "packages");
  const aliases: Array<{ find: string, replacement: string }> = [];

  const dirs = readdirSync(packagesDir, { withFileTypes: true })
    .filter(entry => entry.isDirectory())
    .map(entry => entry.name)
    .sort();

  for (const dir of dirs) {
    const pkgDir = join(packagesDir, dir);
    const pkg = JSON.parse(readFileSync(join(pkgDir, "package.json"), "utf8")) as WorkspacePackageJson;
    const exportsMap = pkg.exports ?? { ".": "./dist/index.js" };
    const exportKeys = Object.keys(exportsMap).sort((a, b) => b.length - a.length);

    for (const subpath of exportKeys) {
      const target = exportsMap[subpath];
      if (subpath === ".") {
        aliases.push({
          find: pkg.name,
          replacement: resolveExportSource(pkgDir, target),
        });
      }
      else if (subpath.startsWith("./")) {
        const rel = subpath.slice(2);
        aliases.push({
          find: `${pkg.name}/${rel}`,
          replacement: resolveExportSource(pkgDir, target),
        });
      }
    }
  }

  return aliases;
}

export default defineConfig({
  resolve: {
    alias: createWorkspaceAliases(),
  },
  test: {
    isolate: false,
    coverage: {
      reporter: ["cobertura", "text", "json-summary", "json"],
      reportsDirectory: "./TestResults/coverage",
      exclude: [
        ...coverageConfigDefaults.exclude,
        "utils/**/*.ts",
        "packages/*/vite.config.ts",
        "examples/**",
      ],
    },
  },
});
