import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { runAntigravitySetup } from './setup-antigravity.mjs'

test('setup:antigravity preserves existing MCP servers, creates backup, installs skill, and is idempotent', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'vw-agy-setup-'))
  try {
    const configPath = path.join(tmpDir, 'mcp_config.json')
    await fs.writeFile(
      configPath,
      JSON.stringify({
        mcpServers: {
          nuxt: { url: 'https://nuxt.com/mcp' },
        },
      }, null, 2) + '\n',
      'utf8',
    )

    // First run: updates config with backup and installs skill + references
    const options = { overrideDir: tmpDir, url: 'http://127.0.0.1:8080/mcp', token: 'vw_agent_test' }
    const first = await runAntigravitySetup(options)
    assert.equal(first.mcpResults.length, 1)
    assert.equal(first.mcpResults[0].status, 'updated')
    assert.ok(first.mcpResults[0].backupPath)

    const updated = JSON.parse(await fs.readFile(configPath, 'utf8'))
    assert.deepEqual(updated.mcpServers.nuxt, { url: 'https://nuxt.com/mcp' })
    assert.equal(updated.mcpServers['visual-workspace'].command, process.execPath)
    assert.equal(updated.mcpServers['visual-workspace'].args[0], '--experimental-strip-types')
    assert.ok(path.isAbsolute(updated.mcpServers['visual-workspace'].args[1]))
    assert.ok(updated.mcpServers['visual-workspace'].args[1].endsWith(path.join('server', 'remote-mcp-stdio.ts')))
    assert.equal(updated.mcpServers['visual-workspace'].env.VISUAL_WORKSPACE_MCP_URL, options.url)

    // Verify backup preserved original content
    const backup = JSON.parse(await fs.readFile(first.mcpResults[0].backupPath, 'utf8'))
    assert.equal(backup.mcpServers['visual-workspace'], undefined)
    assert.deepEqual(backup.mcpServers.nuxt, { url: 'https://nuxt.com/mcp' })

    // Verify skill & references installed
    assert.equal(first.skillResults[0].status, 'installed')
    assert.equal(first.skillResults.length, 8)
    for (const { targetDir } of first.skillResults.slice(1)) {
      const name = path.basename(targetDir)
      assert.equal(await fs.readFile(path.join(targetDir, 'SKILL.md'), 'utf8'),
        await fs.readFile(new URL('../skills/' + name + '/SKILL.md', import.meta.url), 'utf8'))
      await fs.access(path.join(targetDir, 'agents', 'openai.yaml'))
    }
    const skillDir = path.join(tmpDir, 'skills', 'visual-workspace')
    await fs.access(path.join(skillDir, 'SKILL.md'))
    await fs.access(path.join(skillDir, 'references', 'visual-reasoning.md'))
    await fs.access(path.join(skillDir, 'references', 'canvas-operations.md'))
    await fs.access(path.join(skillDir, 'references', 'composition-guide.md'))
    await fs.access(path.join(skillDir, 'references', 'examples.md'))

    // Second run: strictly idempotent (unchanged, no extra backup)
    const second = await runAntigravitySetup(options)
    assert.equal(second.mcpResults[0].status, 'unchanged')
    assert.equal(second.mcpResults[0].backupPath, null)
    assert.ok(second.skillResults.every(item => item.status === 'unchanged'))
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true })
  }
})
