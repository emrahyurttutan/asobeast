import { readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createGenerator } from "ts-json-schema-generator";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const SHARED = join(ROOT, "packages", "shared");
const CONTRACTS = join(SHARED, "src", "contracts");
const OUTPUT_DIR = join(ROOT, "docs", "api-reference");
const CHECK = process.argv.includes("--check");

const CONTRACT_SCHEMAS = [
  {
    name: "webhook payload",
    source: "changes.ts",
    type: "AlertPayload",
    schema: "webhook-payloads.schema.json",
    title: "AsoBeast webhook payload",
    description:
      "The JSON body AsoBeast posts to a webhook that is not a chat service. Generated from the AlertPayload type of @asobeast/shared. Fields are only ever added within a major version, so accept properties you do not know.",
    examples: {
      module: "webhook-examples.ts",
      exportName: "WEBHOOK_PAYLOAD_EXAMPLES",
      file: "webhook-payloads.examples.json",
    },
  },
  {
    name: "keyword inspection",
    source: "keyword-inspections.ts",
    types: [
      "KeywordInspectionRequest",
      "KeywordInspectionBatchRequest",
      "KeywordInspection",
      "KeywordInspectionList",
      "KeywordInspectionBatch",
    ],
    schema: "keyword-inspections.schema.json",
    title: "AsoBeast keyword inspection",
    description:
      "The bodies of the /keyword-inspections routes. POST /keyword-inspections takes a KeywordInspectionRequest and answers a KeywordInspection; POST /keyword-inspections/batch takes a KeywordInspectionBatchRequest and answers a KeywordInspectionBatch; GET /keyword-inspections answers a KeywordInspectionList and GET /keyword-inspections/{id} a KeywordInspection. Generated from the types of @asobeast/shared. Fields are only ever added within a major version, so accept properties you do not know.",
    examples: {
      module: "keyword-inspection-examples.ts",
      exportName: "KEYWORD_INSPECTION_EXAMPLES",
      file: "keyword-inspections.examples.json",
    },
  },
];

function serialize(document) {
  return `${JSON.stringify(document, null, 2)}\n`;
}

function schemaOf(contract, type) {
  return createGenerator({
    path: join(CONTRACTS, contract.source),
    tsconfig: join(SHARED, "tsconfig.json"),
    type,
    expose: "export",
    topRef: true,
    jsDoc: "none",
    additionalProperties: true,
    skipTypeCheck: true,
  }).createSchema(type);
}

function sortedDefinitions(schemas) {
  const definitions = Object.assign(
    {},
    ...schemas.map((schema) => schema.definitions),
  );
  return Object.fromEntries(
    Object.keys(definitions)
      .sort()
      .map((name) => [name, definitions[name]]),
  );
}

function generateSchema(contract) {
  const described = {
    title: contract.title,
    description: contract.description,
  };
  if (contract.type) {
    return { ...schemaOf(contract, contract.type), ...described };
  }
  const schemas = contract.types.map((type) => schemaOf(contract, type));
  return {
    $schema: schemas[0].$schema,
    ...described,
    definitions: sortedDefinitions(schemas),
  };
}

async function loadExamples({ module, exportName }) {
  const source = join(CONTRACTS, module);
  const exported = await import(pathToFileURL(source).href);
  return exported[exportName];
}

async function outputsOf(contract) {
  return [
    [join(OUTPUT_DIR, contract.schema), serialize(generateSchema(contract))],
    [
      join(OUTPUT_DIR, contract.examples.file),
      serialize(await loadExamples(contract.examples)),
    ],
  ];
}

async function differs(path, expected) {
  try {
    return (await readFile(path, "utf8")) !== expected;
  } catch {
    return true;
  }
}

async function main() {
  const outputs = (
    await Promise.all(CONTRACT_SCHEMAS.map((contract) => outputsOf(contract)))
  ).flat();

  if (!CHECK) {
    for (const [path, content] of outputs) {
      await writeFile(path, content);
      console.log(`wrote ${path}`);
    }
    return;
  }

  const stale = [];
  for (const [path, content] of outputs) {
    if (await differs(path, content)) stale.push(path);
  }
  if (stale.length > 0) {
    console.error(
      `${stale.join(" and ")} drifted from the contract types, run pnpm docs:contract-schemas and commit the result`,
    );
    process.exit(1);
  }
  console.log(
    `the ${CONTRACT_SCHEMAS.map(({ name }) => name).join(" and ")} schemas and examples match the types`,
  );
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
