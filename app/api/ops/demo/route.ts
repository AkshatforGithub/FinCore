import { readJson, route } from "@/lib/api";
import { requireOps } from "@/lib/demo-user";
import { runScenario, scenarioSchema } from "@/lib/demo";

export const maxDuration = 120;

// Runs one capstone scenario against the live demo data (ops only).
export const POST = route(async (req) => {
  await requireOps(req);
  const { scenario } = scenarioSchema.parse(await readJson(req));
  return runScenario(scenario);
});
