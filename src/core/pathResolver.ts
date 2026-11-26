import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Resolves the NetForge package root directory across both TypeScript dev/test
 * execution (`src/core/*`) and bundled production execution (`dist/*`).
 */
export function resolvePackageRoot(): string {
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(currentDir, "..", ".."),
    path.resolve(currentDir, ".."),
    currentDir,
  ];

  for (const candidate of candidates) {
    if (existsSync(path.join(candidate, "templates"))) {
      return candidate;
    }
  }

  for (const candidate of candidates) {
    if (existsSync(path.join(candidate, "package.json"))) {
      return candidate;
    }
  }

  return candidates[0];
}

/**
 * Checks whether {@link targetPath} resolves strictly inside {@link parentDir}.
 */
export function isPathInsideDir(targetPath: string, parentDir: string): boolean {
  const relative = path.relative(path.resolve(parentDir), path.resolve(targetPath));
  return (
    relative.length > 0 &&
    !relative.startsWith("..") &&
    !path.isAbsolute(relative)
  );
}

/**
 * Returns ordered candidate template directories, prioritizing the active
 * working directory (`projectRoot`) before falling back to the package bundle.
 */
export function getTemplateDirectories(projectRoot = process.cwd()): string[] {
  const packageRoot = resolvePackageRoot();
  const candidates = [
    path.resolve(projectRoot, "templates"),
    path.resolve(packageRoot, "templates"),
  ];

  return Array.from(new Set(candidates));
}

/**
 * Returns ordered candidate sample data directories, prioritizing the active
 * working directory (`projectRoot`) before falling back to the package bundle.
 */
export function getSampleDirectories(projectRoot = process.cwd()): string[] {
  const packageRoot = resolvePackageRoot();
  const candidates = [
    path.resolve(projectRoot, "data", "samples"),
    path.resolve(packageRoot, "data", "samples"),
  ];

  return Array.from(new Set(candidates));
}

/**
 * Builds ordered candidate absolute paths for a given template reference.
 * User project paths (`projectRoot`) are always checked before package defaults.
 */
export function getTemplateCandidates(
  templatePath: string,
  projectRoot = process.cwd()
): string[] {
  if (path.isAbsolute(templatePath)) {
    return [path.normalize(templatePath)];
  }

  const packageRoot = resolvePackageRoot();
  const strippedPrefix = templatePath.replace(/^templates[/\\]/, "");

  const candidates = [
    path.resolve(projectRoot, templatePath),
    path.resolve(projectRoot, "templates", strippedPrefix),
    path.resolve(packageRoot, templatePath),
    path.resolve(packageRoot, "templates", strippedPrefix),
  ];

  return Array.from(new Set(candidates));
}

/**
 * Searches for a template file by checking the user's working directory first,
 * then falling back to NetForge's bundled `templates/` directory.
 * Returns `null` if no matching file exists.
 */
export function findTemplatePath(
  templatePath: string,
  projectRoot = process.cwd()
): string | null {
  const candidates = getTemplateCandidates(templatePath, projectRoot);

  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }

  return null;
}

/**
 * Resolves a template path against `projectRoot` with fallback to the bundled
 * package `templates/` directory, throwing if the file cannot be found.
 */
export function resolveTemplatePath(
  templatePath: string,
  projectRoot = process.cwd()
): string {
  const found = findTemplatePath(templatePath, projectRoot);
  if (!found) {
    throw new Error(`File template tidak ditemukan di: ${templatePath}`);
  }
  return found;
}
