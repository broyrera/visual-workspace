#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

export const DEFAULT_BRIDGE_PORT = '47832'
export const MCP_SERVER_NAME = 'visual-workspace'
export const SKILL_NAME = 'visual-workspace'

async function pathExists(targetPath) {
  try {
    await fs.access(targetPath)
    return true
  } catch {
    return false
  }
}

export function detectRepoRoot(fromDir = __dirname) {
  return path.resolve(fromDir, '..')
}

export async function verifyMcpEntrypoint(repoRoot, nodeExecPath = process.execPath) {
  const entrypoint = path.join(repoRoot, 'server', 'mcp-server.ts')
  if (!(await pathExists(entrypoint))) {
    throw new Error(`MCP server entrypoint not found at ${entrypoint}`)
  }
  const skillFile = path.join(repoRoot, 'skills', SKILL_NAME, 'SKILL.md')
  if (!(await pathExists(skillFile))) {
    throw new Error(`Visual Workspace skill not found at ${skillFile}`)
  }

  // Verify the actual Node executable supports --experimental-strip-types and parses the entrypoint
  try {
    execFileSync(nodeExecPath, ['--experimental-strip-types', '--check', entrypoint], {
      stdio: 'pipe',
      cwd: repoRoot,
    })
  } catch (error) {
    const stderr = error && typeof error === 'object' && 'stderr' in error
      ? String(error.stderr ?? '').trim()
      : ''
    throw new Error(
      `Node executable (${nodeExecPath}) failed to validate ${entrypoint}.${stderr ? `\n${stderr}` : ''}`,
    )
  }

  return {
    nodeExecPath: path.resolve(nodeExecPath),
    entrypoint: path.resolve(entrypoint),
    skillSourceDir: path.resolve(repoRoot, 'skills', SKILL_NAME),
  }
}

export async function detectAntigravityTargets({
  homeDir = os.homedir(),
  overrideDir = process.env.ANTIGRAVITY_CONFIG_DIR,
} = {}) {
  if (overrideDir) {
    const resolved = path.resolve(overrideDir)
    return {
      mcpConfigPaths: [path.join(resolved, 'mcp_config.json')],
      skillTargetDirs: [path.join(resolved, 'skills', SKILL_NAME)],
    }
  }

  const globalConfigDir = path.join(homeDir, '.gemini', 'config')
  const appDataDir = path.join(homeDir, '.gemini', 'antigravity')

  const mcpConfigPaths = []
  const hasGlobalConfig = await pathExists(globalConfigDir)
  const hasAppData = await pathExists(appDataDir)

  if (hasGlobalConfig || !hasAppData) {
    mcpConfigPaths.push(path.join(globalConfigDir, 'mcp_config.json'))
  }
  if (hasAppData && (await pathExists(path.join(appDataDir, 'mcp_config.json')))) {
    mcpConfigPaths.push(path.join(appDataDir, 'mcp_config.json'))
  }

  // Global skills are discovered in ~/.gemini/config/skills/<name>/SKILL.md
  const skillTargetDirs = [path.join(globalConfigDir, 'skills', SKILL_NAME)]

  return { mcpConfigPaths, skillTargetDirs }
}

function sameJson(a, b) {
  return JSON.stringify(a) === JSON.stringify(b)
}

export async function upsertMcpConfig(configPath, entry, { dryRun = false } = {}) {
  let existing = {}
  const existed = await pathExists(configPath)

  if (existed) {
    const raw = await fs.readFile(configPath, 'utf8')
    const trimmed = raw.trim()
    if (trimmed) {
      let parsed
      try {
        parsed = JSON.parse(trimmed)
      } catch (error) {
        throw new Error(
          `Existing MCP config at ${configPath} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
        )
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error(`Existing MCP config at ${configPath} must be a JSON object.`)
      }
      existing = parsed
    }
  }

  const existingServers =
    existing.mcpServers && typeof existing.mcpServers === 'object' && !Array.isArray(existing.mcpServers)
      ? existing.mcpServers
      : {}

  const previousEntry = existingServers[MCP_SERVER_NAME]
  const mergedEnv = {
    ...(previousEntry && typeof previousEntry === 'object' && previousEntry.env && typeof previousEntry.env === 'object'
      ? previousEntry.env
      : {}),
    ...entry.env,
  }

  const nextEntry = {
    command: entry.command,
    args: entry.args,
    env: mergedEnv,
  }

  const nextConfig = {
    ...existing,
    mcpServers: {
      ...existingServers,
      [MCP_SERVER_NAME]: nextEntry,
    },
  }

  if (existed && sameJson(existing, nextConfig)) {
    return { configPath, status: 'unchanged', backupPath: null }
  }

  let backupPath = null
  if (!dryRun) {
    await fs.mkdir(path.dirname(configPath), { recursive: true })
    if (existed) {
      const stamp = new Date().toISOString().replace(/[:.]/g, '-')
      backupPath = `${configPath}.bak.${stamp}`
      await fs.copyFile(configPath, backupPath)
    }
    await fs.writeFile(configPath, JSON.stringify(nextConfig, null, 2) + '\n', 'utf8')
  }

  return { configPath, status: existed ? 'updated' : 'created', backupPath }
}

async function listFilesRecursive(dir, base = dir) {
  const entries = await fs.readdir(dir, { withFileTypes: true })
  const results = []
  for (const entry of entries) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      results.push(...(await listFilesRecursive(full, base)))
    } else if (entry.isFile()) {
      results.push(path.relative(base, full))
    }
  }
  return results.sort()
}

export async function syncSkillDirectory(sourceDir, targetDir, { dryRun = false } = {}) {
  const sourceFiles = await listFilesRecursive(sourceDir)
  let changed = false

  if (!(await pathExists(targetDir))) {
    changed = true
  } else {
    const targetFiles = await listFilesRecursive(targetDir)
    if (sourceFiles.length !== targetFiles.length || sourceFiles.some((f, i) => f !== targetFiles[i])) {
      changed = true
    } else {
      for (const rel of sourceFiles) {
        const [srcBuf, dstBuf] = await Promise.all([
          fs.readFile(path.join(sourceDir, rel)),
          fs.readFile(path.join(targetDir, rel)),
        ])
        if (!srcBuf.equals(dstBuf)) {
          changed = true
          break
        }
      }
    }
  }

  if (!changed) {
    return { targetDir, status: 'unchanged', files: sourceFiles }
  }

  if (!dryRun) {
    await fs.rm(targetDir, { recursive: true, force: true })
    await fs.mkdir(path.dirname(targetDir), { recursive: true })
    await fs.cp(sourceDir, targetDir, { recursive: true })
  }

  return { targetDir, status: 'installed', files: sourceFiles }
}

export async function runAntigravitySetup(options = {}) {
  const repoRoot = options.repoRoot ?? detectRepoRoot()
  const host = options.host ?? process.env.VISUAL_WORKSPACE_BRIDGE_HOST ?? undefined
  const port = String(options.port ?? process.env.VISUAL_WORKSPACE_BRIDGE_PORT ?? DEFAULT_BRIDGE_PORT)
  const token = options.token ?? process.env.VISUAL_WORKSPACE_BRIDGE_TOKEN ?? undefined
  const dryRun = Boolean(options.dryRun)

  const verified = await verifyMcpEntrypoint(repoRoot, options.nodeExecPath)
  const targets = await detectAntigravityTargets({
    homeDir: options.homeDir,
    overrideDir: options.overrideDir,
  })

  const mcpEntry = {
    command: verified.nodeExecPath,
    args: ['--experimental-strip-types', verified.entrypoint],
    env: {
      ...(host ? { VISUAL_WORKSPACE_BRIDGE_HOST: host } : {}),
      VISUAL_WORKSPACE_BRIDGE_PORT: port,
      ...(token ? { VISUAL_WORKSPACE_BRIDGE_TOKEN: token } : {}),
    },
  }

  const mcpResults = []
  for (const configPath of targets.mcpConfigPaths) {
    mcpResults.push(await upsertMcpConfig(configPath, mcpEntry, { dryRun }))
  }

  const skillResults = []
  for (const skillTargetDir of targets.skillTargetDirs) {
    skillResults.push(await syncSkillDirectory(verified.skillSourceDir, skillTargetDir, { dryRun }))
  }

  return {
    repoRoot,
    port,
    dryRun,
    verified,
    mcpResults,
    skillResults,
  }
}

function parseCliArgs(argv) {
  const opts = { dryRun: false }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--dry-run') opts.dryRun = true
    else if (arg === '--host' && argv[i + 1]) opts.host = argv[++i]
    else if (arg === '--port' && argv[i + 1]) opts.port = argv[++i]
    else if (arg === '--token' && argv[i + 1]) opts.token = argv[++i]
    else if (arg === '--dir' && argv[i + 1]) opts.overrideDir = argv[++i]
  }
  return opts
}

async function main() {
  const opts = parseCliArgs(process.argv.slice(2))
  const result = await runAntigravitySetup(opts)

  console.log(`\nVisual Workspace — Google Antigravity Setup${result.dryRun ? ' (DRY RUN)' : ''}`)
  console.log('='.repeat(54))
  console.log(`Repository:   ${result.repoRoot}`)
  console.log(`Node binary:  ${result.verified.nodeExecPath}`)
  console.log(`MCP entry:    ${result.verified.entrypoint}`)
  console.log(`Bridge port:  ${result.port}`)

  console.log('\nMCP Server Registration:')
  for (const item of result.mcpResults) {
    console.log(`  - [${item.status}] ${item.configPath}`)
    if (item.backupPath) console.log(`    backup: ${item.backupPath}`)
  }

  console.log('\nGlobal Visual Reasoning Skill:')
  for (const item of result.skillResults) {
    console.log(`  - [${item.status}] ${item.targetDir} (${item.files.length} files)`)
  }

  console.log('\nNext Steps:')
  console.log('  1. Restart or reload Google Antigravity so it discovers the visual-workspace MCP server & skill.')
  console.log(`  2. Start Visual Workspace in this repo:\n       cd "${result.repoRoot}" && npm run dev`)
  console.log('  3. Once Antigravity starts the visual-workspace MCP server, check the pairing token in:')
  console.log(`       ${path.join(result.repoRoot, '.visual-workspace-bridge.json')}`)
  console.log('  4. Click the "Agent offline" pill in the Visual Workspace top bar, paste the token, and click Connect.')
  console.log('     (Or open the Quick pair URL printed by the MCP server.)')
  console.log('\nTroubleshooting:')
  console.log('  - Verify the server starts standalone: npm run mcp')
  console.log('  - If you want a stable pairing token across restarts, re-run with:')
  console.log('      npm run setup:antigravity -- --token <your-secret-token>')
  console.log('  - In Antigravity, inspect MCP status under Additional Options (...) > MCP Servers.\n')
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main().catch(error => {
    console.error(`[setup:antigravity] ${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  })
}
