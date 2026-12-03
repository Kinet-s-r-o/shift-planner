import { z } from "zod";

export const DEFAULT_ANTHROPIC_MAX_TOKENS = 8192;
export const anthropicMaxTokensSchema = z.number().int().positive().safe();
