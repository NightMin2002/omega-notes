# 发布 Ω Notes

## 每次发版

1. 确定新版本号。在项目目录运行 `npm run release:prepare -- 2.8.0`，把 `2.8.0` 换成这次的版本。命令会一起修改应用、锁文件和 Android 安装版本号。
2. 通过 Git 提交和推送 `main`。用熟悉的 GitHub Desktop、编辑器 Git 面板或命令行即可。打开 GitHub 的 **Actions**，等 **Check Ω Notes** 通过。它会验证 Windows 构建和数据测试，并提供 Android 测试 APK。
3. 在 **Actions → Release Ω Notes → Run workflow** 选择 `main`，填同一个版本号，启动工作流。
4. 在 **Releases** 打开草稿，检查说明和附件。运行 Windows 安装包和 Android APK，确认后点击 **Publish release**。Windows 老版本之后可在应用内发现更新。Android 用户从同一 GitHub Release 下载 APK 覆盖安装。

草稿应有 Windows EXE、MSI、更新签名、`latest.json` 和 `Omega.Notes_版本_arm64.apk`。可以在 `RELEASE_NOTES.md` 首行写 `<!-- release: v2.8.0 -->` 并填写该版本的说明，工作流会优先采用版本匹配的文件。其他版本的说明从 Git 提交生成。Windows 更新沿用旧版签名密钥。

## 第一次设置签名

打开 GitHub 仓库的 **Settings → Secrets and variables → Actions → New repository secret**。

| Secret | 填写值 |
| --- | --- |
| `TAURI_SIGNING_PRIVATE_KEY` | 已用于旧版 Windows 更新的 Tauri 私钥 |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | 原 Tauri 签名密码（密钥有密码时填写） |
| `ANDROID_KEYSTORE_BASE64` | 下面生成的 Android 签名文件的 Base64 内容 |
| `ANDROID_KEYSTORE_PASSWORD` | 生成 Android 签名文件时输入的密码 |

如已有正式 Android 签名，请沿用原密钥。第一次创建时，在 PowerShell 中运行以下命令。`keytool` 随 JDK 提供，按提示输入密码，并确认创建。密钥文件要单独备份，后续每个 Android 更新都要用同一份签名。

```powershell
$omegaKeyPath = Join-Path $env:USERPROFILE 'omega-release.p12'
& "$env:JAVA_HOME\bin\keytool.exe" -genkeypair -storetype PKCS12 -keystore $omegaKeyPath -alias omega -keyalg RSA -keysize 2048 -validity 10000
[Convert]::ToBase64String([IO.File]::ReadAllBytes($omegaKeyPath)) | Set-Clipboard
```

最后一条命令将 Base64 复制到剪贴板。把它粘贴到 GitHub Secret 后清空剪贴板。保存原文件和密码，避免把密钥、密码或 `.p12` 提交到仓库。Android 签名细节见 [Tauri 签名指南](https://v2.tauri.app/distribute/sign/android/) 和 [Android apksigner 文档](https://developer.android.com/tools/apksigner)。

## 发版失败时

先在 Actions 打开失败步骤。缺签名就补仓库 Secret。版本不一致时重新运行 `npm run release:prepare`，再提交和推送。某次执行已经建立草稿时，可以对原来的运行点 **Re-run failed jobs**。已经公开的版本请递增补丁号后重新发布。

需要先试用时，从 **Check Ω Notes** 下载测试 APK。它使用调试签名，切换到正式 APK 前先导出一份 JSON 备份，再卸载测试版并安装正式版。
