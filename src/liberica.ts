import * as c from './constants.js'
import { downloadFile, downloadExtractAndCacheJDK, getTaggedRelease, getMatchingTags } from './utils.js'
import { spawnSync } from 'child_process'

const LIBERICA_GH_USER = 'bell-sw'
const LIBERICA_RELEASES_REPO = 'LibericaNIK'
const LIBERICA_JDK_TAG_PREFIX = 'jdk-'
const LIBERICA_VM_PREFIX = 'bellsoft-liberica-vm-'

export async function setUpLiberica(javaVersion: string, javaPackage: string): Promise<string> {
  const resolvedJavaVersion = await findLatestLibericaJavaVersion(javaVersion)
  const downloadUrl = await findLibericaURL(resolvedJavaVersion, javaPackage)
  const toolName = determineToolName(javaVersion, javaPackage)
  return downloadExtractAndCacheJDK(async () => downloadFile(downloadUrl), toolName, javaVersion)
}

export async function findLatestLibericaJavaVersion(javaVersion: string): Promise<string> {
  const matchingRefs = await getMatchingTags(
    LIBERICA_GH_USER,
    LIBERICA_RELEASES_REPO,
    `${LIBERICA_JDK_TAG_PREFIX}${javaVersion}`
  )
  let bestMatch: LibericaVersion | undefined
  const prefixLength = `refs/tags/${LIBERICA_JDK_TAG_PREFIX}`.length
  const patternLength = javaVersion.length
  for (const matchingRef of matchingRefs) {
    const tagVersion = matchingRef.ref.substring(prefixLength)
    const version = parseLibericaVersion(tagVersion)
    if (
      version &&
      // pattern '17.0.1' should match '17.0.1+12' but not '17.0.10'
      (tagVersion.length <= patternLength || !isDigit(tagVersion.charAt(patternLength))) &&
      (!bestMatch || compareLibericaVersions(version, bestMatch) > 0)
    ) {
      bestMatch = version
    }
  }
  if (!bestMatch) {
    throw new Error(
      `Unable to find the latest version for JDK${javaVersion}. Please make sure the java-version is set correctly. ${c.ERROR_HINT}`
    )
  }
  return bestMatch.text
}

export async function findLibericaURL(javaVersion: string, javaPackage: string): Promise<string> {
  const release = await getTaggedRelease(
    LIBERICA_GH_USER,
    LIBERICA_RELEASES_REPO,
    LIBERICA_JDK_TAG_PREFIX + javaVersion
  )
  const platform = determinePlatformPart()
  const assetPrefix = `${LIBERICA_VM_PREFIX}${determineVariantPart(javaPackage)}openjdk`
  const assetSuffix = `-${platform}${c.GRAALVM_FILE_EXTENSION}`
  const version = parseLibericaVersion(javaVersion)
  for (const asset of release.assets) {
    if (version && asset.name.startsWith(assetPrefix) && asset.name.endsWith(assetSuffix)) {
      const assetVersion = parseLibericaVersion(asset.name.substring(assetPrefix.length).split('-')[0])
      if (assetVersion && assetVersionMatches(assetVersion, version)) {
        return asset.browser_download_url
      }
    }
  }
  throw new Error(
    `Unable to find asset for java-version: ${javaVersion}, java-package: ${javaPackage}, platform: ${platform}. ${c.ERROR_REQUEST}`
  )
}

// Liberica tags have three to five numeric parts (21.0.13+6, 21.0.13.1+6, 25.0.5.0.3+6), which is not semver.
export interface LibericaVersion {
  text: string
  numbers: number[]
  build: number
}

export function parseLibericaVersion(text: string): LibericaVersion | undefined {
  const match = /^(\d+(?:\.\d+)*)(?:\+(\d+))?$/.exec(text)
  if (!match) {
    return undefined
  }
  return { text, numbers: match[1].split('.').map(Number), build: match[2] ? Number(match[2]) : 0 }
}

export function compareLibericaVersions(a: LibericaVersion, b: LibericaVersion): number {
  const length = Math.max(a.numbers.length, b.numbers.length)
  for (let i = 0; i < length; i++) {
    const difference = (a.numbers[i] ?? 0) - (b.numbers[i] ?? 0)
    if (difference !== 0) {
      return difference
    }
  }
  return a.build - b.build
}

// Asset names may carry extra parts after the tag's version: tag 21.0.13+6 has assets named 21.0.13.0.3+6.
export function assetVersionMatches(assetVersion: LibericaVersion, tagVersion: LibericaVersion): boolean {
  return (
    assetVersion.build === tagVersion.build &&
    tagVersion.numbers.every((number, index) => assetVersion.numbers[index] === number)
  )
}

function determineToolName(javaVersion: string, javaPackage: string) {
  const variant = determineVariantPart(javaPackage)
  const platform = determinePlatformPart()
  return `${LIBERICA_VM_PREFIX}${variant}${platform}`
}

function determineVariantPart(javaPackage: string) {
  return javaPackage !== null && javaPackage.includes('+fx') ? 'full-' : ''
}

function determinePlatformPart() {
  if (isMuslBasedLinux()) {
    return `linux-${c.JDK_ARCH}-musl`
  } else {
    return `${c.JDK_PLATFORM}-${c.GRAALVM_ARCH}`
  }
}

function isMuslBasedLinux() {
  if (c.IS_LINUX) {
    const output = spawnSync('ldd', ['--version']).stderr.toString('utf8')
    if (output.includes('musl')) {
      return true
    }
  }
  return false
}

function isDigit(c: string) {
  return c.charAt(0) >= '0' && c.charAt(0) <= '9'
}
