import fs from "node:fs";
import path from "node:path";
import Ajv2020 from "ajv/dist/2020.js";
import type { ValidateFunction } from "ajv";

const instances = new Map<string, Ajv2020>();

export function contractValidator<T>(repoRoot: string, contract: "audit" | "eval", definition: string): ValidateFunction<T> {
  const file = path.join(repoRoot, "contracts", `${contract}_schema.json`);
  let ajv = instances.get(file);
  if (!ajv) {
    ajv = new Ajv2020({ strict: false, allErrors: true });
    const schema = JSON.parse(fs.readFileSync(file, "utf8"));
    ajv.addSchema(schema, contract);
    instances.set(file, ajv);
  }
  const validator = ajv.getSchema<T>(`${contract}#/$defs/${definition}`);
  if (!validator) throw new Error(`Missing contract definition ${definition}`);
  return validator;
}
