import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express, { type Express, type Request, type Response } from "express";
import YAML, { YAMLParseError } from "yaml";
import {
  findTemplatePath,
  getSampleDirectories,
  getTemplateDirectories,
  isPathInsideDir,
} from "../core/pathResolver.js";
import { renderConfig } from "../core/renderer.js";
import {
  getTemplateWarnings,
  validateNetworkData,
  validateTemplateRequirements,
} from "../core/validator.js";

export interface SampleEntry {
  name: string;
  path: string;
  content: string;
}

interface RenderRequestBody {
  templatePath?: unknown;
  yamlContent?: unknown;
}

function toPosixPath(value: string): string {
  return value.split(path.sep).join("/");
}

/**
 * Resolves the static frontend directory across both `tsx` dev mode (`src/ui/public`)
 * and `tsup` production builds (`dist/public`).
 */
export function resolveUiPublicDir(): string {
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(currentDir, "public"),
    path.resolve(process.cwd(), "src/ui/public"),
    path.resolve(process.cwd(), "dist/public"),
  ];

  for (const candidate of candidates) {
    if (existsSync(path.join(candidate, "index.html"))) {
      return candidate;
    }
  }

  return candidates[0];
}

async function scanTemplatesRecursively(
  dir: string,
  baseRoot: string
): Promise<string[]> {
  if (!existsSync(dir)) {
    return [];
  }

  const entries = await readdir(dir, { withFileTypes: true });
  const results: string[] = [];

  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const nested = await scanTemplatesRecursively(fullPath, baseRoot);
      results.push(...nested);
    } else if (entry.isFile() && entry.name.endsWith(".njk")) {
      results.push(toPosixPath(path.relative(baseRoot, fullPath)));
    }
  }

  return results;
}

async function loadTemplatesAcrossRoots(projectRoot: string): Promise<string[]> {
  const templateDirs = getTemplateDirectories(projectRoot);
  const discovered = new Set<string>();

  for (const templateDir of templateDirs) {
    const rootDir = path.dirname(templateDir);
    const entries = await scanTemplatesRecursively(templateDir, rootDir);
    for (const entry of entries) {
      discovered.add(entry);
    }
  }

  return Array.from(discovered).sort((a, b) => a.localeCompare(b));
}

async function loadSampleFiles(projectRoot: string): Promise<SampleEntry[]> {
  const sampleDirs = getSampleDirectories(projectRoot);
  const seenNames = new Set<string>();
  const samples: SampleEntry[] = [];

  for (const samplesDir of sampleDirs) {
    if (!existsSync(samplesDir)) {
      continue;
    }

    const baseRoot = path.resolve(samplesDir, "..", "..");
    const entries = await readdir(samplesDir, { withFileTypes: true });
    const yamlFiles = entries
      .filter(
        (entry) =>
          entry.isFile() &&
          (entry.name.endsWith(".yaml") || entry.name.endsWith(".yml"))
      )
      .sort((a, b) => a.name.localeCompare(b.name));

    for (const file of yamlFiles) {
      if (seenNames.has(file.name)) {
        continue;
      }
      seenNames.add(file.name);
      const fullPath = path.join(samplesDir, file.name);
      const content = await readFile(fullPath, "utf-8");
      samples.push({
        name: file.name,
        path: toPosixPath(path.relative(baseRoot, fullPath)),
        content,
      });
    }
  }

  return samples.sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Creates and configures the Express application for the NetForge Web UI dashboard.
 */
export function createUiApp(projectRoot = process.cwd()): Express {
  const app = express();
  const publicDir = resolveUiPublicDir();
  const templateDirs = getTemplateDirectories(projectRoot);

  app.use(express.json({ limit: "1mb" }));

  app.get("/favicon.ico", (_req: Request, res: Response) => {
    res.status(204).end();
  });

  app.get("/api/templates", async (_req: Request, res: Response) => {
    try {
      const templates = await loadTemplatesAcrossRoots(projectRoot);
      res.json({ success: true, templates });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Gagal memindai template.";
      res.status(500).json({ success: false, error: message });
    }
  });

  app.get("/api/samples", async (_req: Request, res: Response) => {
    try {
      const samples = await loadSampleFiles(projectRoot);
      res.json({ success: true, samples });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Gagal memuat data sample.";
      res.status(500).json({ success: false, error: message });
    }
  });

  app.post("/api/render", async (req: Request, res: Response) => {
    const { templatePath, yamlContent } = (req.body ?? {}) as RenderRequestBody;

    if (typeof templatePath !== "string" || templatePath.trim().length === 0) {
      res.status(400).json({
        success: false,
        error: "Template path wajib dipilih.",
      });
      return;
    }

    if (typeof yamlContent !== "string" || yamlContent.trim().length === 0) {
      res.status(400).json({
        success: false,
        error: "Konten YAML tidak boleh kosong.",
      });
      return;
    }

    const resolvedTemplate = findTemplatePath(templatePath, projectRoot);
    const candidateInProject = path.resolve(projectRoot, templatePath);
    const targetToCheck = resolvedTemplate ?? candidateInProject;

    const isInsideTemplates =
      targetToCheck.endsWith(".njk") &&
      templateDirs.some((dir) => isPathInsideDir(targetToCheck, dir));

    if (!isInsideTemplates) {
      res.status(400).json({
        success: false,
        error: "Path template harus berupa file .njk di dalam direktori templates/.",
      });
      return;
    }

    if (!resolvedTemplate) {
      res.status(400).json({
        success: false,
        error: `File template tidak ditemukan di: ${templatePath}`,
      });
      return;
    }

    try {
      let parsedYaml: unknown;
      try {
        parsedYaml = YAML.parse(yamlContent);
      } catch (error) {
        const reason =
          error instanceof YAMLParseError || error instanceof Error
            ? error.message
            : String(error);
        throw new Error(`Sintaks YAML tidak valid: ${reason}`);
      }

      const validatedData = validateNetworkData(parsedYaml);
      validateTemplateRequirements(resolvedTemplate, validatedData);

      const warnings = getTemplateWarnings(resolvedTemplate, validatedData);
      const rendered = await renderConfig(resolvedTemplate, validatedData);

      res.json({
        success: true,
        result: rendered,
        ...(warnings.length > 0 ? { warnings } : {}),
        meta: {
          hostname: validatedData.device.hostname,
          vendor: validatedData.device.vendor,
        },
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Gagal me-render konfigurasi.";
      res.status(400).json({ success: false, error: message });
    }
  });

  app.use(express.static(publicDir));

  app.get("/", (_req: Request, res: Response) => {
    res.sendFile(path.join(publicDir, "index.html"));
  });

  return app;
}
