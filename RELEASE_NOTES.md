<!-- release: v2.8.0 -->

## Windows 和 Android

- Windows 保留侧栏、双栏笔记浏览器和桌面微件。
- Android 新增独立的笔记列表、底部导航和触屏写作界面。

## 笔记保存与同步

- 本地笔记使用 SQLite，首次启动时会迁移旧 Markdown，原文件继续保留。
- 云同步可选。两端连接同一个 Supabase 项目和账号后，可同步笔记、标签、分类、排序和回收站。离线编辑会在联网后同步，同时修改同一篇时会保留冲突副本。
- 支持导出 JSON 备份和 Markdown 压缩包。任务、待办和设备设置按设备保存。

## 安装

- Windows 选择 x64 的 EXE 或 MSI 安装包。升级前可以在旧版导出一份 JSON。
- Android 手机选择 ARM64 APK。若之前安装的是调试版，请先导出备份，再卸载调试版并安装正式版。

[配置云同步](https://github.com/NightMin2002/omega-notes/blob/main/docs/08-%E4%BA%91%E5%90%8C%E6%AD%A5%E9%85%8D%E7%BD%AE.md)
