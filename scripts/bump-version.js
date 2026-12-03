#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs'

const project = new URL('../', import.meta.url)
const files = {
  package: new URL('package.json', project),
  npmLock: new URL('package-lock.json', project),
  tauri: new URL('src-tauri/tauri.conf.json', project),
  cargo: new URL('src-tauri/Cargo.toml', project),
  cargoLock: new URL('src-tauri/Cargo.lock', project),
}
const cargoVersion = /^(\[package\]\r?\nname = "omega-notes"\r?\nversion = ")[^"]+("[ \t]*\r?$)/m
const lockVersion = /^(name = "omega-notes"\r?\nversion = ")[^"]+("[ \t]*\r?$)/m

const pkg = JSON.parse(readFileSync(files.package, 'utf8'))
const npmLock = JSON.parse(readFileSync(files.npmLock, 'utf8'))
const tauri = JSON.parse(readFileSync(files.tauri, 'utf8'))
const cargo = readFileSync(files.cargo, 'utf8')
const cargoLock = readFileSync(files.cargoLock, 'utf8')
const check = process.argv[2] === '--check'
const next = check ? (process.argv[3] || pkg.version) : process.argv[2]
const match = /^(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})$/.exec(next ?? '')
const androidCode = match && Number(match[1]) * 1_000_000 + Number(match[2]) * 1_000 + Number(match[3])
if (!match || !androidCode) {
  console.error('版本号应为主版本.次版本.补丁版本，例如 2.8.0。')
  process.exit(1)
}

if (!cargoVersion.test(cargo) || !lockVersion.test(cargoLock) || !npmLock.packages?.['']) {
  console.error('找不到版本字段，请检查项目清单。')
  process.exit(1)
}

if (check) {
  const values = {
    'package.json': pkg.version,
    'package-lock.json': npmLock.version,
    'package-lock.json packages[""]': npmLock.packages[''].version,
    'tauri.conf.json': tauri.version,
    'Cargo.toml': cargo.match(cargoVersion)[0].split('"')[3],
    'Cargo.lock': cargoLock.match(lockVersion)[0].split('"')[3],
  }
  const different = Object.entries(values).filter(([, value]) => value !== next)
  if (tauri.bundle?.android?.versionCode !== androidCode) different.push(['Android versionCode', tauri.bundle?.android?.versionCode])
  if (different.length) {
    for (const [file, value] of different) console.error(`${file} 的值为 ${value}，请先运行 npm run release:prepare -- ${next}`)
    process.exit(1)
  }
  console.log(`v${next} 版本配置一致，Android versionCode ${androidCode}`)
} else {
  const writeJson = (path, data) => writeFileSync(path, `${JSON.stringify(data, null, 2)}\n`)
  pkg.version = next
  npmLock.version = next
  npmLock.packages[''].version = next
  npmLock.packages[''].engines = pkg.engines
  tauri.version = next
  tauri.bundle.android = { ...tauri.bundle.android, versionCode: androidCode }
  writeJson(files.package, pkg)
  writeJson(files.npmLock, npmLock)
  writeJson(files.tauri, tauri)
  writeFileSync(files.cargo, cargo.replace(cargoVersion, (_, prefix, suffix) => `${prefix}${next}${suffix}`))
  writeFileSync(files.cargoLock, cargoLock.replace(lockVersion, (_, prefix, suffix) => `${prefix}${next}${suffix}`))
  console.log(`已准备 v${next}，请提交改动后到 GitHub Actions 运行 Release。`)
}
