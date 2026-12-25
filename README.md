# My Tab 个人云端工作台

My Tab 是一款桌面 Chrome 新标签页扩展。安装后即可使用搜索、本机书签、标签页整理和稍后查看。需要多台电脑同步时，可以自建单账号后台，管理云端快捷方式、收藏、订阅和服务器。

![My Tab 首页，使用示例快捷方式](docs/home.png)

## 功能

- **首页**显示本地日期和时钟，支持 Google、Bing、百度、DuckDuckGo 搜索。登录后可添加云端网址，通过「管理快捷方式」编辑或移除。首页保留底部导航，各管理页从顶部导航或左上角 My Tab 返回首页。搜索框也可打开 HTTP(S) 地址，输入常用裸域名时自动补全 HTTPS。
- **收藏夹**打开后默认读取本机浏览器书签。在左栏搜索或选择文件夹，在右栏勾选网址。目录仅列出直属书签，可用上下方向键切换。点击弹窗外的背景、按 Esc 或点击关闭按钮即可返回。点击“批量导入”可保留原文件夹或指定云端目录，云端收藏另有编辑入口。
- **标签页**支持按标题和域名筛选。关闭匹配项前会询问确认，范围涵盖当前浏览器资料的所有窗口。首页、标签页、收藏夹、订阅和服务器页面按 `/` 可聚焦搜索框。
- **外观**跟随系统切换日出、月夜两套内置背景。在“设置 → 新标签页背景”上传图片，或分页浏览并点选 Lorem Picsum 图库，所选背景保存在当前电脑，切回浅色模式时自动恢复。
- **订阅账本**：ChatGPT、X、云服务器、代理等均可自行录入；支持月付、季付、年付、自定义天数和一次性费用，记录币种、到期日、自动续费及备注。不同币种分别汇总，不进行汇率换算；历史总投入按累计实付计算。旧记录点击「补录实付」填写截至今天的合计（含本期），以后每次付款用「记一笔」追加，金额有误可编辑修正。只保存累计金额，不保存逐笔流水，也不会根据自动续费或到期日推算扣款。停用服务请勾选「已停订」保留历史投入，删除记录会一并移除实付。
- **服务器**：HTTP 接口健康检查、已有 JSON 指标接口或独立 Linux 探针。显示 CPU、内存、根分区、运行时长、网络累计及网速，过期数据单独标识。
- **共享与备份**：同一私有账号、独立设备会话、版本冲突提示、离线只读快照、JSON 导入导出。

打开的标签页和稍后查看只保存在当前浏览器。本机书签仅在手动选择并导入时复制到自己的后台。服务端只提供 API。

## 安装扩展

1. 在仓库页面选择 **Code → Download ZIP** 并解压，或用 Git 克隆仓库。
2. 在源码目录执行 `python3 scripts/package.py`，将生成的 `output/my-tab-dev.zip` 解压到一个固定文件夹。打包只用 Python 标准库。
3. 打开 `chrome://extensions`，启用开发者模式，选择“加载已解压的扩展程序”，选中含 `manifest.json` 的扩展文件夹。升级时覆盖原文件夹后点击“重新加载”。

新标签页“设置”中填统一后台**根地址**、账号、密码和设备名称。远程地址必须 HTTPS；本地测试支持 `http://127.0.0.1:8765`。所有电脑使用相同后台与账号，但各自登录取得独立会话。后台站点权限在连接时申请，本机收藏权限在点击查看时申请。

`my-tab-dev.zip` 只含扩展文件，不能单独提供云同步。`output/my-tab-source.zip` 包含后台、探针、测试与部署说明。首次可直接使用标签页和本机收藏，云端功能需要启动后台。

## 本地启动后台

需要 Python 3.13+。在源码目录运行：

```sh
python3 -m venv server/.venv
server/.venv/bin/pip install -r server/requirements.lock.txt
export TAB_USERNAME=admin
# 首次部署先用密码管理器生成并保存主密钥。已有数据库必须使用原主密钥。
export TAB_MASTER_KEY="$(python3 -c 'import getpass; print(getpass.getpass("主密钥（至少32个字符）: "))')"
export TAB_PASSWORD="$(python3 -c 'import getpass; print(getpass.getpass("登录密码（至少12个字符）: "))')"
server/.venv/bin/uvicorn app:app --app-dir server --host 127.0.0.1 --port 8765
```

Windows 的虚拟环境命令目录为 `server/.venv/Scripts`。数据库默认在启动目录的 `data/dashboard.db`，也可用 `TAB_DATABASE` 指定绝对路径。后台是**单个私有账号**，没有公开注册或多租户功能。设备会话有效期 30 天；到期重新登录。在设置中可查看、撤销设备。更换密码不会撤销既有会话，需另行撤销。

## 云端部署准备

请使用自己的域名、TLS 证书和全新数据库。反向代理示例见 [Nginx 模板](deploy/nginx.example.conf)。

1. 复制 `.env.example` 为 `.env`，填写登录密码（至少 12 字符）和随机主密钥（至少 32 字符），将 `.env` 权限设为 `600`。
2. 运行 `docker compose up -d --build`。后台只映射到宿主机 `127.0.0.1:8765`，数据库使用持久卷。
3. HTTPS 反代转发该地址；限制请求体 1 MB，配置登录访问频率和合理超时。扩展填域名根地址。
4. 两台电脑登录验证共享、撤销、重启后数据保留，再按需接入探针。

主密钥与数据库分开备份，恢复必须使用原主密钥；丢失后无法解密集成凭据。不要将本版作为多用户公开服务。

## 备份与恢复

扩展设置可导出普通业务记录，不含设备令牌、探针令牌或集成密钥。导入预检整份 JSON，任何非法项都会整体拒绝；同 ID 保留云端版本，收藏还按文件夹和规范化 URL 去重。单次上限 2,000 项、1 MB。每次导入前后台保留最近五份业务快照（`import_backups` 表）。

完整数据库备份应使用 SQLite backup API，包含 WAL 中的已提交内容，不能在运行时只复制 `.db`：

```sh
# 根据实际数据库位置修改路径；Docker 部署需在容器内对 /data/dashboard.db 执行。
python3 -c "import sqlite3; src=sqlite3.connect('data/dashboard.db'); dst=sqlite3.connect('dashboard-backup.db'); src.backup(dst); dst.close(); src.close()"
```

恢复时先停止后台，将备份放入正确持久化位置并恢复文件属主，配合原主密钥重新启动。恢复会恢复备份时的会话，必要时重新撤销旧设备。已做临时库的在线备份、恢复和旧库升级测试；生产恢复演练需在最终服务器完成。

## Linux 探针

扩展新增服务器，选择“主动探针上报”，点击“配置探针”生成 JSON。将 `agent/probe.py` 与配置放到 Linux 上：

```sh
chmod 600 config.json
python3 probe.py config.json
```

探针只读 `/proc` 和磁盘信息，主动经 HTTPS 上报，不开放入站端口、不执行远程命令、不需要 Docker socket。配置文件属于运行探针的用户，可用专用普通用户和 systemd 长期管理。启动后立即上报一轮，默认每小时采样和同步，最短 10 秒；生成新令牌立即废止旧令牌。远程必须 HTTPS，本机测试允许回环 HTTP。

内存为 `MemTotal - MemAvailable`，磁盘为根分区。网络默认只统计 IPv4/IPv6 默认路由对应的网卡，避免 Docker 网桥重复计数；找不到默认路由时网络指标留空。若需指定，在 JSON 配置增加 `"interfaces": ["eth0"]`（填写真实网卡名）。同时选择物理、桥接或隧道接口可能重复计数，界面会显示统计范围。

后台用同一次开机、同一统计范围的相邻有效采样计算字节/秒。重启、网卡变化、计数回退、时钟异常或采样间隔过长时网速留空；超过一小时零五分钟未更新标记过期，不据此判断服务器关机。

## HTTP / JSON 采集

检查由后台发起，耗时是后台到目标的延迟。每个目标每小时自动检查一次，同时最多四个检查。手动检查复用最近 30 秒的结果。每次请求有 8 秒总时限、64 KiB 响应上限，不跟随重定向。

默认只允许公网 HTTP/HTTPS；DNS 解析后校验所有 IP，连接固定到已校验 IP。必要的内网检查由部署者显式配置 `TAB_MONITOR_ALLOW_CIDRS`（逗号分隔的具体 CIDR）。禁止无必要地允许整个私网或全网。HTTPS JSON/HTTP 接口可配置 Bearer 令牌，更换地址或模式会清除旧令牌。

JSON 必须含 `cpu`、`memoryUsed`、`memoryTotal`、`diskUsed`、`diskTotal`、`uptime`、`sampledAt`；容量/累计流量单位字节，时间为 Unix 秒。可选 `rxBytes`、`txBytes`、`networkScope`、`schemaVersion: 1`。现有不带版本的接口仍兼容。失败保留上次指标并显示错误；HTTP 历史成功结果过期后不会显示为当前正常。

## 验证与打包

```sh
server/.venv/bin/python -m pytest server -q
npm ci
npx playwright install chromium
npm run test:browser
npm run package
```

浏览器测试创建临时数据库与两份独立资料，关闭后清理，不使用日常 Chrome 登录。测试副本预授予本机后台和收藏权限；正式 manifest 仍为按需授权。`TAB_TEST_PYTHON` 可指定测试 Python，`CHROMIUM_EXECUTABLE` 可指定兼容的 Chromium 可执行文件。测试截图位于 `output/playwright`，打包清单只允许明确列出的文件，校验值在 `output/SHA256SUMS.txt`。

数据库版本为 4，建议使用独立的新数据库。

## 项目来源

标签页管理功能基于 Zara Zhang 的 [Tab Out](https://github.com/zarazhangrui/tab-out) 改造。原项目的版权与许可声明见 [LICENSE.tab-out](LICENSE.tab-out)，该文件仅说明原项目的许可。
