import * as liberica from '../src/liberica'
import * as c from '../src/constants'
import * as path from 'path'
import { expect, test } from '@jest/globals'
import { fileURLToPath } from 'url'

const dirname = path.dirname(fileURLToPath(import.meta.url))
process.env['RUNNER_TOOL_CACHE'] = path.join(dirname, 'TOOL_CACHE')
process.env['RUNNER_TEMP'] = path.join(dirname, 'TEMP')

/* eslint jest/expect-expect: ["error", { "assertFunctionNames": ["expect", "expectLatestToBe", "expectURL"] }] */

test('find latest JDK version', async () => {
  // Make sure the action can find the latest Java version for known major versions
  await expectLatestToBe('11', atLeast('11.0.22+12'))
  await expectLatestToBe('11.0.22', upToBuild('11.0.22+12'))
  await expectLatestToBe('11.0.22+12', exactly('11.0.22+12'))

  await expectLatestToBe('17', atLeast('17.0.10+13'))
  await expectLatestToBe('17.0.10', upToBuild('17.0.10+13'))
  await expectLatestToBe('17.0.10+13', exactly('17.0.10+13'))

  await expectLatestToBe('21', atLeast('21.0.2+14'))
  await expectLatestToBe('21.0.2', upToBuild('21.0.2+14'))
  await expectLatestToBe('21.0.2+14', exactly('21.0.2+14'))

  // Outdated major version
  await expectLatestToFail('20')

  // Tags with four or five numeric parts, such as 21.0.13.1+6 and 25.0.5.0.3+6
  await expectLatestToBe('21.0.13', atLeast('21.0.13+6'))
  await expectLatestToBe('25.0.5', upToBuild('25.0.5.0.3+6'))
  await expectLatestToBe('25.0.5.0.3+6', exactly('25.0.5.0.3+6'))

  // Outdated CPU versions
  await expectLatestToFail('11.0.2') // should not resolve to 11.0.22
  await expectLatestToFail('17.0.1') // should not resolve to 17.0.10
  await expectLatestToFail('17.0.7+11')
  await expectLatestToFail('21.0.0+8')
  await expectLatestToFail('21.0.1')

  // Incorrect build number
  await expectLatestToFail('17.0.10+10')
}, 30000)

test('find asset URL', async () => {
  await expectURL('11.0.22+12', '', 'bellsoft-liberica-vm-openjdk11.0.22')
  await expectURL('17.0.10+13', 'jdk', 'bellsoft-liberica-vm-openjdk17.0.10')

  // The asset names carry extra version parts: bellsoft-liberica-vm-openjdk21.0.13.0.3+6-23.1.13+1-<platform>
  await expectURL('21.0.13+6', 'jdk', 'bellsoft-liberica-vm-openjdk21.0.13.0.3+6')

  if (!c.IS_LINUX) {
    // This check can fail on Linux because there's no `jdk+fx` package for aarch64 and/or musl
    await expectURL('21.0.2+14', 'jdk+fx', 'bellsoft-liberica-vm-full-openjdk21.0.2')
  }
}, 10000)

type verifier = (version: liberica.LibericaVersion) => void

function parse(version: string): liberica.LibericaVersion {
  const parsed = liberica.parseLibericaVersion(version)
  if (!parsed) {
    throw new Error(`Not a Liberica version: ${version}`)
  }
  return parsed
}

function atLeast(expectedMinVersion: string): verifier {
  const expected = parse(expectedMinVersion)
  return function (version) {
    expect(version.numbers[0]).toBe(expected.numbers[0])
    if (liberica.compareLibericaVersions(version, expected) < 0) {
      throw new Error(`Version ${version.text} is older than ${expectedMinVersion}`)
    }
  }
}

function upToBuild(expectedMinVersion: string): verifier {
  const expected = parse(expectedMinVersion)
  const atLeastVerifier = atLeast(expectedMinVersion)
  return function (version) {
    atLeastVerifier(version)
    expect(version.numbers.slice(0, 3)).toEqual(expected.numbers.slice(0, 3))
  }
}

function exactly(expectedVersion: string): verifier {
  const expected = parse(expectedVersion)
  return function (version) {
    if (liberica.compareLibericaVersions(version, expected) != 0) {
      throw new Error(`Expected version ${expectedVersion} but got ${version.text}`)
    }
  }
}

async function expectLatestToBe(pattern: string, verify: verifier) {
  verify(parse(await liberica.findLatestLibericaJavaVersion(pattern)))
}

async function expectLatestToFail(pattern: string) {
  try {
    const result = await liberica.findLatestLibericaJavaVersion(pattern)
    throw new Error(`findLatest(${pattern}) should have failed but returned ${result}`)
  } catch (err) {
    if (!(err instanceof Error)) {
      throw new Error('Unexpected non-Error', { cause: err })
    }
    expect(err.message).toContain(`Unable to find the latest version for JDK${pattern}`)
  }
}

async function expectURL(javaVersion: string, javaPackage: string, expectedPrefix: string) {
  const url = await liberica.findLibericaURL(javaVersion, javaPackage)
  expect(url).toBeDefined()
  const parts = url.split('/')
  const file = decodeURIComponent(parts[parts.length - 1])
  expect(file.startsWith(expectedPrefix)).toBe(true)
}

test('parse and compare Liberica versions', () => {
  expect(liberica.parseLibericaVersion('21.0.13+6')).toEqual({ text: '21.0.13+6', numbers: [21, 0, 13], build: 6 })
  expect(liberica.parseLibericaVersion('25.0.5.0.3+6')?.numbers).toEqual([25, 0, 5, 0, 3])
  expect(liberica.parseLibericaVersion('21')?.build).toBe(0)
  expect(liberica.parseLibericaVersion('21.0.13+6-ea')).toBeUndefined()
  expect(liberica.parseLibericaVersion('latest')).toBeUndefined()

  const newer = (a: string, b: string) => liberica.compareLibericaVersions(parse(a), parse(b)) > 0
  expect(newer('21.0.13.1+6', '21.0.13+6')).toBe(true)
  expect(newer('21.0.13+7', '21.0.13+6')).toBe(true)
  expect(newer('17.0.10+13', '17.0.9+11')).toBe(true) // numeric, not lexicographic
  expect(newer('25.0.5.1+6', '25.0.5.0.3+6')).toBe(true)
  expect(newer('21.0.13+6', '21.0.13.0.0+6')).toBe(false)
  expect(newer('21.0.13.0.0+6', '21.0.13+6')).toBe(false)
})

test('match asset versions to tag versions', () => {
  const matches = (asset: string, tag: string) => liberica.assetVersionMatches(parse(asset), parse(tag))
  expect(matches('21.0.13.0.3+6', '21.0.13+6')).toBe(true)
  expect(matches('21.0.12+11', '21.0.12+11')).toBe(true)
  expect(matches('21.0.13.0.3+6', '21.0.13.0.3+6')).toBe(true)
  expect(matches('17.0.10+13', '17.0.1+13')).toBe(false)
  expect(matches('21.0.13.0.3+6', '21.0.13+7')).toBe(false)
  expect(matches('21.0.13+6', '21.0.13.1+6')).toBe(false)
})
