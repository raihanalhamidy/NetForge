import { access } from "node:fs/promises";
import { constants } from "node:fs";
import path from "node:path";
import nunjucks from "nunjucks";
import type { NetworkData } from "../types/config.js";
import { findTemplatePath } from "./pathResolver.js";
import { validateTemplateRequirements } from "./validator.js";

/**
 * Error thrown when loading or rendering a Nunjucks template fails.
 */
export class TemplateRenderError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "TemplateRenderError";
  }
}

/**
 * Extracts the IPv4 address portion from a CIDR string (e.g. `"10.10.10.2/24"` -> `"10.10.10.2"`).
 */
export function cidrToIp(value: string): string {
  const trimmed = value.trim();
  const [ip] = trimmed.split("/");
  return ip ?? trimmed;
}

/**
 * Converts a CIDR string or prefix length (e.g. `"10.10.10.2/24"` or `"/24"`)
 * into a dotted-decimal IPv4 subnet mask (e.g. `"255.255.255.0"`).
 */
export function cidrToMask(value: string): string {
  const trimmed = value.trim();
  let prefixRaw: string;

  if (trimmed.includes("/")) {
    const parts = trimmed.split("/");
    if (parts.length !== 2 || parts[1].trim().length === 0) {
      return value;
    }
    prefixRaw = parts[1].trim();
  } else if (/^\d+$/.test(trimmed)) {
    prefixRaw = trimmed;
  } else {
    return value;
  }

  const prefix = Number(prefixRaw);
  if (!Number.isInteger(prefix) || prefix < 0 || prefix > 32) {
    return value;
  }

  const mask = prefix === 0 ? 0 : (~0 << (32 - prefix)) >>> 0;
  return [
    (mask >>> 24) & 255,
    (mask >>> 16) & 255,
    (mask >>> 8) & 255,
    mask & 255,
  ].join(".");
}

function createNunjucksEnv(templateDir: string): nunjucks.Environment {
  const loader = new nunjucks.FileSystemLoader(templateDir, {
    noCache: true,
  });

  const env = new nunjucks.Environment(loader, {
    autoescape: false,
    trimBlocks: true,
    lstripBlocks: true,
  });

  env.addFilter("cidrToIp", cidrToIp);
  env.addFilter("cidrToMask", cidrToMask);
  // Keep legacy filter aliases for backward compatibility with existing templates.
  env.addFilter("ip_only", cidrToIp);
  env.addFilter("subnet_mask", cidrToMask);

  return env;
}

/**
 * Renders a network configuration template with validated {@link NetworkData}.
 */
export async function renderConfig(
  templatePath: string,
  data: NetworkData
): Promise<string> {
  const resolvedPath = findTemplatePath(templatePath);

  if (!resolvedPath) {
    throw new TemplateRenderError(
      `File template tidak ditemukan di: ${templatePath}`
    );
  }

  try {
    await access(resolvedPath, constants.F_OK);
  } catch (error) {
    throw new TemplateRenderError(
      `File template tidak ditemukan di: ${templatePath}`,
      { cause: error }
    );
  }

  validateTemplateRequirements(resolvedPath, data);

  const templateDir = path.dirname(resolvedPath);
  const templateName = path.basename(resolvedPath);
  const env = createNunjucksEnv(templateDir);

  try {
    return env.render(templateName, data);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new TemplateRenderError(
      `Gagal me-render template ${templatePath}: ${reason}`,
      { cause: error }
    );
  }
}
