import { readFile, writeFile, mkdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'
import {
  compactExchangeSchema,
  contextExportSchema,
  fullDocumentExportSchema,
} from '../src/exchange.ts'
import { patchSchema } from '../src/patch.ts'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const checkOnly = process.argv.includes('--check')

const targets = [
  {
    file: path.join(root, 'schemas', 'document.schema.json'),
    title: 'Visual Workspace Full Document Export',
    description: 'Lossless versioned document export envelope wrapping canonical Board v4 and Viewport.',
    schema: fullDocumentExportSchema,
  },
  {
    file: path.join(root, 'schemas', 'exchange.schema.json'),
    title: 'Visual Workspace Compact AI Exchange',
    description: 'Compact exchange format optimized for AI-generated diagrams using currently supported primitives.',
    schema: compactExchangeSchema,
  },
  {
    file: path.join(root, 'schemas', 'context.schema.json'),
    title: 'Visual Workspace Scoped Context Export',
    description: 'Scoped context export with boundary relationship metadata and zero dangling internal links.',
    schema: contextExportSchema,
  },
  {
    file: path.join(root, 'schemas', 'patch.schema.json'),
    title: 'Visual Workspace Incremental Patch',
    description: 'Versioned domain-level patch protocol for atomic incremental document edits.',
    schema: patchSchema,
  },
]

await mkdir(path.join(root, 'schemas'), { recursive: true })
let drifted = false

for (const target of targets) {
  const jsonSchema = {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    title: target.title,
    description: target.description,
    ...z.toJSONSchema(target.schema),
  }
  const rendered = JSON.stringify(jsonSchema, null, 2) + '\n'
  if (checkOnly) {
    let existing = ''
    try {
      existing = await readFile(target.file, 'utf8')
    } catch {
      existing = ''
    }
    if (existing !== rendered) {
      console.error(`Schema drift detected in ${path.relative(root, target.file)}. Run "npm run schemas:generate".`)
      drifted = true
    }
  } else {
    await writeFile(target.file, rendered, 'utf8')
    console.log(`Generated ${path.relative(root, target.file)}`)
  }
}

if (checkOnly && drifted) process.exit(1)
