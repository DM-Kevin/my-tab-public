# My Tab

**My Tab 是一款桌面 Chrome 新标签页扩展。** 按 `/` 搜索，打开收藏夹，或者把散落在多个窗口里的标签页按网站收好。需要在几台电脑之间共享常用网址、订阅账本和服务器状态时，可以接入自己的后台。

[**下载最新版 Chrome 扩展（ZIP）**](https://github.com/DM-Kevin/my-tab-public/releases/latest/download/my-tab-chrome.zip) · [安装步骤](#安装扩展) · [所有版本](https://github.com/DM-Kevin/my-tab-public/releases)

解压后在 `chrome://extensions/` 打开 **开发者模式**，点击 **加载已解压的扩展程序**，选中包含 `manifest.json` 的文件夹。

[功能预览](#功能预览) · [部署后台](#部署后台) · [连接多台电脑](#连接多台电脑) · [常见问题](#常见问题) · [下载完整源码](https://github.com/DM-Kevin/my-tab-public/archive/refs/heads/main.zip)

![My Tab 浅色首页，包含时钟、全局搜索、本机与云端快捷方式、固定目录及导航提醒](docs/home.png)

| 我想做什么 | 从这里开始 |
| --- | --- |
| 搜索、添加本机快捷方式、看书签、整理标签页、换壁纸 | [安装扩展](#安装扩展) 即可，无需账号和服务器 |
| 在一台电脑体验云端功能 | [用 Python 在本机试用](#在本机试用后台)，或按 Docker 教程运行到健康检查 |
| 在多台电脑同步 | 在一台服务器上[部署后台并配置 HTTPS](#部署后台)，然后[逐台登录](#连接多台电脑) |
| 看 Linux 主机配置、资源用量或接口状态 | 登录后[接入服务器监控](#接入服务器监控) |
| 升级、迁移或恢复数据 | [备份与恢复](#备份与恢复) · [升级与改密](#升级与改密) |

## 安装扩展

Windows、macOS 和 Linux 上的桌面 Chrome 都可以直接加载扩展包，无需安装 Python、Node.js 或 Docker。

1. [下载最新版 my-tab-chrome.zip](https://github.com/DM-Kevin/my-tab-public/releases/latest/download/my-tab-chrome.zip)，**完整解压**到一个长期保留的文件夹，例如「文档」下的 `MyTab`。
2. 打开该文件夹，确认能直接看到 `manifest.json`、`index.html` 和 `icons`。如果只看见一个同名子文件夹，再进入一层。
3. 在 Chrome 地址栏输入 `chrome://extensions/`，打开右上角的 **开发者模式**，点击 **加载已解压的扩展程序**，选中上一步的文件夹。
4. 按 Windows / Linux 的 `Ctrl+T` 或 macOS 的 `⌘T`。看到时钟、搜索框和底部导航就安装成功了。若 Chrome 询问是否保留新标签页更改，选择保留。

首次点 **收藏夹** 时，Chrome 会询问是否允许访问书签。只用本机功能可以到这里结束。有关浏览器操作，可对照 [Chrome 加载本地扩展图解](https://developer.chrome.com/docs/extensions/get-started/tutorial/hello-world#load-unpacked)。

> [!TIP]
> 安装后可以删除 ZIP，请保留解压后的文件夹。若直链无法下载，请在 [GitHub Releases](https://github.com/DM-Kevin/my-tab-public/releases/latest) 的 **Assets** 中选择 `my-tab-chrome.zip`。自建后台或参与开发时再下载[完整源码](https://github.com/DM-Kevin/my-tab-public/archive/refs/heads/main.zip)，将后台配置和数据保存在扩展目录之外。

<details>
<summary>开发者可选 · 从源码自行打包</summary>

下载并解压[完整源码](https://github.com/DM-Kevin/my-tab-public/archive/refs/heads/main.zip)，用终端进入含 `scripts` 的源码根目录。打包只用 Python 3 标准库，下面两条命令按系统选一条。

```sh
# macOS / Linux
python3 scripts/package.py
```

```powershell
# Windows PowerShell，已安装 Python 启动器
py -3 scripts/package.py
```

| 生成文件 | 用途 |
| --- | --- |
| `output/my-tab-dev.zip` | 精简扩展包，解压后直接加载。发布到 Releases 时统一命名为 `my-tab-chrome.zip`，以便沿用下载直链 |
| `output/my-tab-source.zip` | 源码、后台、探针、测试和本说明的截图 |
| `output/SHA256SUMS.txt` | 两个压缩包的 SHA-256 校验值 |

</details>

## 功能预览

截图来自独立浏览器资料，使用示例数据。点击图片可放大查看。

### 首页和快捷方式

按 `/` 聚焦搜索框。输入 `fs` 试试查找“飞书”，也可以直接输入名称、标题或网址。搜索范围包括已打开的标签页、已授权的本机书签、云端收藏和快捷方式。结果按网址去重，已有标签页排在前面。用 `↑` `↓` 选择，按回车切换到对应窗口或打开网址。按 `Esc` 收起结果。

直接按回车会使用左侧选中的 Google、Bing、百度或 DuckDuckGo。输入 `example.org` 可直达网站。用下列指令可以临时切换搜索网站，保留默认引擎。

| 输入示例 | 在哪里搜索 |
| --- | --- |
| `gh react` | GitHub |
| `yt 摄影入门` | YouTube |
| `b 许昌` | 百度 |
| `g Docker` | Google |

| 全局搜索 · 用拼音首字母查找 | 极简模式 · 点击时钟进入 |
| :---: | :---: |
| [![搜索 fs 列出已打开的飞书标签和本机书签、云端收藏、快捷方式](docs/search.png)](docs/search.png) | [![隐藏搜索和导航，只留下时钟和壁纸](docs/minimal.png)](docs/minimal.png) |

- **本机快捷方式**　未登录时点 **添加网址** 就能保存。登录后新建网址可以选择 **仅本机** 或 **云端**。已有本机网址不会自动上传，在 **管理快捷方式** 中逐项点 **同步到云端**，确认成功后首页只保留云端这一份。
- **整理首页**　拖动网址和已固定的目录图标即可排序，也可选中图标按 `Alt + ← / →`。右键点网址可以编辑。排序与固定入口只对当前浏览器生效，其他设备的排列不受影响。
- **极简模式**　点击时间只保留时钟和壁纸，再点一次或按 `Esc` 退出。打开新的标签页仍显示完整首页。
- **导航提醒**　标签页显示可安全去重的副本数。订阅账本只统计今天至第 7 天内到期且未停订的项目。服务器显示检查失败或数据过期的主机数，只有过期数据时显示灰色。没有待处理项时隐藏数字。鼠标悬停可看说明，管理页点左上角 **My Tab** 或顶部 **首页** 返回。

| 深色首页 · 跟随系统切换 | 管理快捷方式 · 按需同步 |
| :---: | :---: |
| [![深色首页的月夜背景](docs/home-dark.png)](docs/home-dark.png) | [![管理快捷方式弹窗，可编辑或移除已保存的网址](docs/shortcuts.png)](docs/shortcuts.png) |

### 标签页和稍后查看

**标签页** 默认按网站汇总 **所有窗口**，也可切换为 **当前窗口**。切换时保留搜索词。想只关一部分时，先筛选标题或域名，再核对 **关闭匹配项** 上的数量。

- **批量保护**　整组关闭、全部关闭、关闭匹配项和去重都会跳过固定页与有声页。按钮数字只计算可关闭的页面，仍可单独点叉关闭某一页。
- **重新打开**　关闭后 10 秒内点底部的 **重新打开**，按原窗口和顺序重新载入本次关闭的网址。原窗口已关闭时会另开窗口。恢复入口只在发起操作的 My Tab 页面短暂保留，刷新或关闭该页后失效。未提交的表单、播放进度等页面状态无法还原。
- **稍后查看**　单页点书签形按钮。选择 **整组稍后看** 或 **匹配项稍后看**，确认后先保存再关闭。批量操作跳过固定页和有声页，重复网址只收一份，写入失败不会关页。关闭后点 **重新打开** 仍会保留待阅读记录。链接在本机保存，读完后可归档。

![标签页按网站分组，可切换窗口范围，固定的日历页不计入批量关闭数量](docs/tabs.png)

### 本机书签和云端收藏

首页点 **收藏夹** 默认显示本机书签。选中文件夹只显示它直接包含的网址，用 `↑` `↓` 切换目录。点弹窗外的空白处或按 `Esc` 返回。

进入本机或云端文件夹后，点 **固定到首页** 即可从首页图标直接进入这个目录。点 **打开本组** 在后台打开直属的 HTTP(S) 网页，搜索时只打开匹配项，重复网址只打开一次，超过 10 个网址会先询问。**取消固定** 保留所有原书签。退出云端账号后，当前设备的云端目录入口会随缓存一起清除。

| 本机书签 · 勾选要导入的网址 | 云端收藏 · 搜索、编辑和删除 |
| :---: | :---: |
| [![本机书签在开发文档文件夹中勾选三项](docs/bookmarks-local.png)](docs/bookmarks-local.png) | [![云端收藏中的开发文档文件夹和网址列表](docs/bookmarks-cloud.png)](docs/bookmarks-cloud.png) |

要让另一台电脑也能用这些链接，登录后勾选 HTTP(S) 书签，选择 **保留原文件夹** 或 **指定云端文件夹**，再点 **批量导入**。导入只复制所选网址。后续在云端改名或删除，本机原书签保持不变。

### 订阅账本

点 **＋ 新增** 填写金额、币种、付费周期和到期日。可选月付、季付、年付、自定义天数或一次性费用。用到期筛选找出未来 7 天或 30 天要续费的服务。

| 账本 · 按币种查看预算和历史总投入 | 新增订阅 · 填写到期日和累计实付 |
| :---: | :---: |
| [![订阅账本分别汇总人民币和美元，并显示到期时间](docs/subscriptions.png)](docs/subscriptions.png) | [![以设计素材库年费为例的新增订阅表单](docs/subscription-editor.png)](docs/subscription-editor.png) |

例如年费 ¥198 的服务已经付过两年，新增时填 **每期金额 198、每年、累计实付 396**。月预算会折算成 ¥16.50，历史总投入计入 ¥396。下次付款后点 **记一笔** 追加，新录入时漏填的可用 **补录实付** 补齐。

- 各币种单独汇总，历史总投入只累计已填实付。勾选自动续费不会自动记账。账本保留累计金额，不保存逐笔流水。
- 停用时勾选 **已停订**，历史投入会保留。已停订和一次性费用不计入后续预算。删除记录会连同历史投入一起移除。

### 服务器和设置

| 服务器 · 每小时更新状态和配置 | 设置 · 背景、账号、设备和备份 |
| :---: | :---: |
| [![服务器卡片展示流量、CPU、内存、磁盘、处理器型号和系统版本](docs/servers.png)](docs/servers.png) | [![设置页中的背景预览、后台地址、设备管理和备份入口](docs/settings.png)](docs/settings.png) |

- **服务器** 支持按名称、分组或配置检索。要看硬件和系统信息，可[安装 Linux 探针](#接入服务器监控)。
- **设置 → 新标签页背景** 可以上传 16 MB 以内的图片，或分页浏览 Lorem Picsum 图库。深色模式使用内置月夜，切回浅色时恢复所选图片。

**哪些数据会同步？** 标签页、稍后查看、本机快捷方式、排序、目录入口、搜索引擎偏好和壁纸都留在当前浏览器。云端快捷方式、云端收藏、订阅和服务器记录会同步到你配置的后台。匹配候选和拼音首字母时在本机处理，提交网络搜索时才把关键词发给所选网站。浏览在线图库时会访问图片服务。

## 部署后台

后台是**单账号 API**，供自己的几台电脑共用。它不提供网页控制台、公开注册或多用户隔离。只想本机体验可以跳到 [Python 启动方式](#在本机试用后台)。

```text
电脑 A 的扩展 ─┐
               ├─ HTTPS 443 → Nginx → 127.0.0.1:8765 → API → SQLite 持久卷
电脑 B 的扩展 ─┤
Linux 探针 ────┘  可选，主动上报
```

以下以 Ubuntu、Docker Compose 和**同一台宿主机上的 Nginx** 为例。所有 `tab.example.org` 都是示例，请换成自己的域名。如果只在本机试用 Docker，可跳过域名、开放端口和 Nginx 配置，完成第 3 步后直接登录。

### 1. 准备服务器和源码

- 准备一个子域名，将 DNS 的 A 记录指向服务器公网 IPv4。若有 AAAA 记录，确保对应的 IPv6 也能访问该服务器。
- 对外提供 HTTPS 443。以下 HTTP 验证及跳转还需要 80。**无需开放 8765**。
- 按 [Docker 官方 Ubuntu 安装指南](https://docs.docker.com/engine/install/ubuntu/) 安装 Docker Engine 和 Compose 插件。下文假定当前用户可以运行 `docker`。先检查 `docker info` 和 `docker compose version` 能正常执行。
- 新服务器可执行以下命令。已有反向代理的机器沿用现有入口，跳过安装 Nginx，避免端口冲突。

```sh
sudo apt update
sudo apt install -y git curl openssl nano nginx
git clone https://github.com/DM-Kevin/my-tab-public.git
cd my-tab-public
```

后续的 Compose 命令都在含 [compose.yaml](compose.yaml) 的目录中执行。建议固定这个目录名，Compose 默认按项目名区分数据卷。

### 2. 创建账号和密钥

首次部署在下面两种方法中选一种。**已有数据库时请沿用原配置**。

- 手动填写时，将 [.env.example](.env.example) 复制为 `.env`，执行 `chmod 600 .env` 后用编辑器填入下表的值。
- 自动生成时，在服务器终端运行下面的命令。它使用两份独立随机值，并在 `.env` 已存在时停止，避免重置现有账号。

```sh
(
  set -euC
  umask 077
  password=$(openssl rand -hex 18)
  master=$(openssl rand -hex 32)
  printf '%s\n' 'TAB_USERNAME=admin' "TAB_PASSWORD=$password" \
    "TAB_MASTER_KEY=$master" 'TAB_MONITOR_ALLOW_CIDRS=' > .env
)
```

| 配置项 | 如何填写 |
| --- | --- |
| `TAB_USERNAME` | 登录账号，默认 `admin` |
| `TAB_PASSWORD` | 至少 12 个字符，供扩展登录使用 |
| `TAB_MASTER_KEY` | 至少 32 个字符，用于保护监控接口凭据。单独安全备份，恢复时需要原值 |
| `TAB_MONITOR_ALLOW_CIDRS` | 默认留空。仅在确有需要时填写受信任的目标网段，多个 CIDR 用逗号分隔 |

在可信终端用 `nano .env` 查看自动生成的账号和密码，存入密码管理器。主密钥只留给后台。请勿提交、截图或分享 `.env`。若用自定义值，注意 [Compose 对引号和美元符号的处理](https://docs.docker.com/compose/how-tos/environment-variables/variable-interpolation/)。

### 3. 启动并检查服务

```sh
docker compose config -q
docker compose up -d --build --wait
docker compose ps
curl -fsS http://127.0.0.1:8765/api/health
```

检查 `backend` 的状态是否为 `healthy`，最后一条命令应返回 `{"status":"ok"}`。启动失败可运行 `docker compose logs --tail=80 backend`。数据保存在命名卷 `dashboard-data` 中，容器内路径为 `/data/dashboard.db`。

如果 Docker 运行在安装扩展的同一台电脑上，现在就能用 `http://127.0.0.1:8765` [登录试用](#连接多台电脑)。其他电脑请继续配置 HTTPS。

### 4. 配置域名和 HTTPS

已有 HTTPS 入口时，保留原来的证书和站点。为 My Tab 单独建一个域名，将 `/api/` 路径原样转发到 `http://127.0.0.1:8765`，保留 `Authorization` 和请求体，避免登录接口跳转。可参考 [Nginx 模板](deploy/nginx.example.conf) 的访问频率、1 MB 请求体和超时限制。

<details open>
<summary>新服务器 · 用 Certbot 和仓库自带的 Nginx 模板</summary>

先确保 DNS 生效、80 端口可达，且 `sudo nginx -t` 检查通过。按照 [Certbot 的 Nginx 安装说明](https://certbot.eff.org/instructions?ws=nginx&os=snap) 安装 Certbot 及 Nginx 插件。已有有效证书时跳过申请步骤。

```sh
# 先替换示例域名。下列命令在同一终端内执行。
domain=tab.example.org
sudo certbot certonly --nginx -d "$domain"
sudo certbot certificates
```

查看输出中的证书链和私钥路径。确认 `/etc/nginx/nginx.conf` 的 `http` 块包含 `/etc/nginx/conf.d/*.conf`，且同一域名没有其他站点配置。以下命令仅在目标文件尚不存在时复制模板。

```sh
site=/etc/nginx/conf.d/my-tab.conf
sudo test ! -e "$site" && sudo cp deploy/nginx.example.conf "$site"
sudoedit "$site"
```

在编辑器中完成三处配置。

1. 把模板中所有 `tab.example.org` 替换成实际域名，包括 80 端口的跳转地址。
2. 将 `ssl_certificate` 和 `ssl_certificate_key` 改为上一步查到的完整路径，例如 `/etc/letsencrypt/live/tab.example.org/fullchain.pem` 和 `/etc/letsencrypt/live/tab.example.org/privkey.pem`。保留行尾的分号。
3. 保留 `limit_req_zone` 在两个 `server` 块外。`location /api/` 中的 `proxy_pass http://127.0.0.1:8765;` 保持原样，末尾加斜杠会改变[转发路径](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_pass)。

```sh
sudo nginx -t && sudo systemctl reload nginx
sudo certbot renew --dry-run
```

使用 Certbot 时，确认已启用自动续期，并在[续期成功后重载 Nginx](https://eff-certbot.readthedocs.io/en/stable/using.html#renewing-certificates)。自行提供证书时按签发方流程续期，跳过 Certbot 命令。

</details>

如果反向代理也运行在容器里，`127.0.0.1` 指向代理容器自身。请让代理和后台加入同一专用 Docker 网络，使用能解析到后台容器的服务名（同一 Compose 网络内为 `http://backend:8765`）。

### 5. 从另一台电脑验证

将下面的域名换成实际地址，在服务器以外的电脑上运行。Windows PowerShell 可用 `curl.exe`。

```sh
curl -fsS https://tab.example.org/api/health
curl -sS -i https://tab.example.org/api/me
```

第一条应返回 `{"status":"ok"}`，第二条在未登录时应返回 **401**。若证书校验失败，先检查域名、证书链和系统时间。使用仓库模板时，直接打开域名首页只会看到健康状态。

## 连接多台电脑

在每台电脑上分别安装扩展，打开新标签页右上角的 **设置**。

| 表单 | 示例或来源 |
| --- | --- |
| 后台地址 | `https://tab.example.org`，只填根地址，不带 `/api`、查询参数或子路径 |
| 设备名称 | 使用容易区分的名字，例如「书房台式机」「随身笔记本」 |
| 账号、密码 | `.env` 中的 `TAB_USERNAME` 和 `TAB_PASSWORD` |

点 **连接并登录**，允许扩展访问该后台站点。看到 **云端已连接** 后，可以做一次同步验证。

1. 在电脑 A 首页点 **添加网址**，确认保存位置为 **云端**，再保存一个测试链接。
2. 在电脑 B 用同一账号登录，打开新的 My Tab 首页，确认链接出现。
3. 在 B 的 **管理快捷方式** 中改名，回到 A 重新打开首页核对。还可用两份独立 Chrome 用户资料完成这项测试。

每台设备单独登录，会话有效期 30 天。电脑停用或丢失时，从其他电脑打开 **设置 → 查看并管理设备 → 撤销该设备**。断网时已有缓存可以只读查看，恢复连接后再刷新编辑。

## 在本机试用后台

想先试试账本、云端收藏和快捷方式，可以在同一台电脑直接运行 Python 后台。与 Docker 方式二选一，两者默认都占用 `8765`。准备 Python 3.13 或更高版本，在**独立的后台源码目录**操作。

<details>
<summary>macOS / Linux</summary>

```sh
python3 -m venv server/.venv
server/.venv/bin/python -m pip install -r server/requirements.lock.txt

# 在密码管理器中生成并保管两个不同的值。下次启动时输入原值，终端不会回显。
export TAB_USERNAME=admin
export TAB_MASTER_KEY="$(python3 -c 'import getpass; print(getpass.getpass("主密钥（至少 32 个字符） "))')"
export TAB_PASSWORD="$(python3 -c 'import getpass; print(getpass.getpass("密码（至少 12 个字符） "))')"
server/.venv/bin/python -m uvicorn app:app --app-dir server --host 127.0.0.1 --port 8765
```

</details>

<details>
<summary>Windows PowerShell</summary>

```powershell
py -3 -m venv server/.venv
.\server\.venv\Scripts\python.exe -m pip install -r server/requirements.lock.txt

# 隐藏终端输入。每次启动请使用原来的主密钥。
$env:TAB_USERNAME = "admin"
$env:TAB_MASTER_KEY = [System.Net.NetworkCredential]::new("", (Read-Host "主密钥（至少 32 个字符）" -AsSecureString)).Password
$env:TAB_PASSWORD = [System.Net.NetworkCredential]::new("", (Read-Host "密码（至少 12 个字符）" -AsSecureString)).Password
.\server\.venv\Scripts\python.exe -m uvicorn app:app --app-dir server --host 127.0.0.1 --port 8765
```

</details>

保持终端运行，用浏览器访问 `http://127.0.0.1:8765/api/health`，确认返回 `{"status":"ok"}`。在扩展设置里填 **`http://127.0.0.1:8765`** 和刚才设定的账号、密码。按 `Ctrl+C` 停止后台。

直接启动 Python 时，通过环境变量传入配置，应用不会自行加载 `.env`。数据库默认位于启动目录下的 `data/dashboard.db`，可以用 `TAB_DATABASE` 指定绝对路径。换到服务器时，可用[导出与导入](#备份与恢复)迁移业务记录。

## 接入服务器监控

登录后点 **服务器 → ＋ 新增**。一条记录选择一种监控方式。**管理入口** 仅供点击跳转，**采集地址** 才是后台实际请求的接口。

| 监控方式 | 适合什么情况 | 数据来源 |
| --- | --- | --- |
| 主动探针上报 | 能在 Linux 主机上安装脚本，需要硬件配置、CPU、内存、磁盘和网络数据 | 被监控主机主动向后台上报 |
| HTTP 接口健康检查 | 只想知道网站或 API 是否可用 | 后台请求目标，显示状态码和耗时 |
| JSON 指标接口 | 已经有自己的指标服务 | 后台读取符合格式的 JSON |

### Linux 主动探针

1. 新增服务器时选择 **主动探针上报** 并保存。在该卡片右上角打开 **··· → 配置探针**，复制弹窗里的完整 JSON。每台机器使用各自的配置。**令牌只显示一次，重新生成会立即废止旧令牌。**
2. 将 [agent/probe.py](agent/probe.py) 复制到目标 Linux 主机。确认目标能访问配置中的 HTTPS 域名，`python3 --version` 为 3.10 或更高。探针只用标准库，无需开放入站端口或连接 Docker socket。
3. 用运行探针的普通用户，在脚本所在目录保存并检查配置。用编辑器粘贴 JSON，避免在终端历史里留下令牌。

```sh
umask 077
nano config.json
chmod 600 config.json
python3 -m json.tool config.json > /dev/null
python3 probe.py config.json
```

探针启动约一秒后上报首个样本，成功时保持静默。回到 **服务器** 点 **刷新**，看到「近期收到上报」后，用 `Ctrl+C` 结束前台测试，再按需配置常驻运行。

<details>
<summary>用 systemd 管理探针，开机自动运行</summary>

以下命令适用于使用 systemd 的 Ubuntu / Debian 主机。先在上一步的目录运行，确认 `/usr/bin/python3` 满足版本要求。首次创建专用用户，以后更新时跳过 `useradd`。

```sh
sudo useradd --system --no-create-home --shell /usr/sbin/nologin mytab-probe
sudo install -d -m 755 /opt/my-tab-probe
sudo install -m 644 probe.py /opt/my-tab-probe/probe.py
sudo install -o mytab-probe -m 600 config.json /opt/my-tab-probe/config.json
sudoedit /etc/systemd/system/my-tab-probe.service
```

在服务文件中填入以下内容。

```ini
[Unit]
Description=My Tab Linux Probe
After=network-online.target
Wants=network-online.target

[Service]
User=mytab-probe
ExecStart=/usr/bin/python3 /opt/my-tab-probe/probe.py /opt/my-tab-probe/config.json
Restart=on-failure
RestartSec=15
NoNewPrivileges=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
```

```sh
sudo systemctl daemon-reload
sudo systemctl enable --now my-tab-probe
sudo systemctl status my-tab-probe --no-pager
sudo journalctl -u my-tab-probe -n 30 --no-pager
```

更新脚本或轮换令牌后，重新安装相应文件并执行 `sudo systemctl restart my-tab-probe`。妥善清理中转位置的配置副本。

</details>

探针默认每小时采样一次。网速来自相邻有效样本的平均值，首轮、重启后或网卡变化时可能留空。探针会选取默认路由对应的网卡，需要指定时可在 JSON 中加入 `"interfaces": ["eth0"]`，网卡名以目标机器为准。内存按 `MemTotal - MemAvailable` 计算，磁盘显示根分区。超过 65 分钟无新数据会标记过期，此时先确认探针和网络状态。

<details>
<summary>HTTP 与 JSON 接口设置、字段示例</summary>

填入能直接响应的采集地址，保存后打开卡片 **··· → 立即检查**。需要 Bearer 令牌时使用 HTTPS 地址，在 **··· → 配置访问令牌** 中保存令牌本身。切换地址或监控方式后需重新配置令牌。

- 后台约每小时检查一次，手动检查会复用最近 30 秒的结果。耗时表示从后台到目标的请求时间。HTTP 2xx 表示请求成功，检查不跟随重定向，单次限时 8 秒，响应体上限 64 KiB，最多同时检查 4 个目标。
- 默认仅允许公网目标。确需内网采集时，在 `TAB_MONITOR_ALLOW_CIDRS` 中仅放行必要目标的 CIDR，重新创建后台容器。检测前会检查域名解析出的所有 IP。
- JSON 接口还需要返回指标对象。以下数字仅作格式示例，请将 `sampledAt` 换成每次采集时的 **Unix 秒**。

```json
{
  "schemaVersion": 1,
  "cpu": 12.5,
  "memoryUsed": 1073741824,
  "memoryTotal": 4294967296,
  "diskUsed": 8589934592,
  "diskTotal": 42949672960,
  "uptime": 172800,
  "sampledAt": 1767225600,
  "rxBytes": 125000000,
  "txBytes": 64000000,
  "networkScope": "eth0",
  "hostSpecs": {
    "logicalCpus": 2,
    "architecture": "x86_64",
    "os": "Debian GNU/Linux 12"
  }
}
```

必需字段为 `cpu`（0–100）、`memoryUsed`、`memoryTotal`、`diskUsed`、`diskTotal`（字节）、`uptime` 和 `sampledAt`（秒）。示例中其余字段可省略，`rxBytes` 和 `txBytes` 为累计字节数。完整校验规则见 [server/monitoring.py](server/monitoring.py)。

</details>

## 备份与恢复

**换后台、迁移个人记录** 时，先打开 **设置 → 备份与迁移 → 导出云端数据（不含凭据）**。在新后台登录后选择 JSON，点 **导入所选备份**。

- 导出包含云端快捷方式、云端收藏、订阅和服务器记录。本机快捷方式、排序和固定目录不在该备份中。网址和备注可能包含私人信息，请妥善保管。设备会话、监控凭据和采样数据不随 JSON 迁移，迁移后需要重新配置探针及接口令牌。
- 单次导入最多 2,000 条，文件大小限制为 1 MB。导入前整批校验，同 ID 保留现有云端版本，收藏还会按目录和规范化网址去重。后台保留最近五份导入前的业务快照。

**完整迁移或灾难恢复** 需要 SQLite 备份与原 `.env`。分开保管数据库和密钥，定期在独立环境试恢复。运行中的数据库使用 WAL，直接复制 `dashboard.db` 可能遗漏已提交的变更。

<details>
<summary>Docker 在线备份，包含完整性检查</summary>

在后台项目目录用 Linux Shell 运行以下命令。它使用 [SQLite 在线备份 API](https://docs.python.org/3/library/sqlite3.html#sqlite3.Connection.backup)，通过标准输出将数据库传到宿主机。请保留 `-T` 和输出重定向。

```sh
(
  set -eu
  umask 077
  dir=$(mktemp -d "$HOME/my-tab-backup.XXXXXXXX")
  docker compose exec -T backend python - > "$dir/dashboard.db.part" <<'PY'
import shutil, sqlite3, sys, tempfile
from pathlib import Path

with tempfile.TemporaryDirectory() as work:
    path = Path(work) / "backup.db"
    src = sqlite3.connect("file:/data/dashboard.db?mode=ro", uri=True)
    dst = sqlite3.connect(path)
    src.backup(dst)
    src.close()
    if dst.execute("PRAGMA integrity_check").fetchone() != ("ok",):
        raise SystemExit("数据库完整性检查失败")
    dst.close()
    with path.open("rb") as backup:
        shutil.copyfileobj(backup, sys.stdout.buffer)
PY
  test -s "$dir/dashboard.db.part"
  mv "$dir/dashboard.db.part" "$dir/dashboard.db"
  printf '已备份到 %s/dashboard.db\n' "$dir"
)
```

只使用最后打印出的 `dashboard.db`，将它保存到另一处受保护的存储。该文件包含业务数据和会话信息，不能上传到公开仓库。

</details>

<details>
<summary>恢复到新的 Docker 数据卷，保留原卷以便回退</summary>

建议先在独立主机上演练。准备与备份匹配的源码和原 `.env`。以下使用全新的 Compose 项目名 `mytabrestore`，并拒绝覆盖已有数据库。演练和正式恢复要分别使用新项目名。

正式迁移时，先暂停客户端写入和探针上报，完成最后一次在线备份，再将下面的 `backup` 改成**这份最终备份**的实际路径。保持暂停写入直到新后台验证完成。

```sh
backup="$HOME/my-tab-backup.XXXXXXXX/dashboard.db"
docker compose -p mytabrestore build backend
docker compose -p mytabrestore run --rm -T --no-deps backend python -c '
from pathlib import Path
import shutil, sqlite3, sys, tempfile

data = Path("/data")
if list(data.glob("dashboard.db*")):
    raise SystemExit("目标卷已有数据库，请使用新的项目名")
with tempfile.TemporaryDirectory(dir=data) as work:
    source = Path(work) / "restore.db"
    with source.open("xb") as out:
        shutil.copyfileobj(sys.stdin.buffer, out)
    db = sqlite3.connect(source)
    if db.execute("PRAGMA integrity_check").fetchone() != ("ok",):
        raise SystemExit("备份完整性检查失败")
    print("业务记录数", db.execute("SELECT count(*) FROM records").fetchone()[0])
    db.close()
    source.rename(data / "dashboard.db")
' < "$backup"
```

确认输出记录数符合预期后再启动。若在原主机上切换，在原部署目录执行 `docker compose stop backend` 释放 8765 端口，然后回到恢复目录。不要让新旧实例同时对外写入。

```sh
docker compose -p mytabrestore up -d --wait
curl -fsS http://127.0.0.1:8765/api/health
```

登录后抽查收藏、账本、监控和设备列表。恢复也会带回备份时的会话，必要时再次撤销旧设备。确认流量已指向新实例后恢复客户端写入和探针上报。后续管理恢复实例的 Compose 命令需继续带 `-p mytabrestore`。若在原主机上切换失败，可先停止恢复实例，再用原项目名启动原服务。

</details>

## 升级与改密

| 操作 | 步骤 |
| --- | --- |
| 更新扩展 | [下载最新版扩展](https://github.com/DM-Kevin/my-tab-public/releases/latest/download/my-tab-chrome.zip)，解压并覆盖**原安装目录**中的扩展文件。在 `chrome://extensions/` 找到 My Tab，点重新加载，重新打开新标签页。无需卸载 |
| 更新 Docker 后台 | 先备份，回到原部署目录。Git 安装执行 `git pull --ff-only`，ZIP 安装更新源码并保留原 `.env`。然后执行 `docker compose up -d --build --wait`，复查健康接口和业务数据 |
| 修改账号或密码 | 在服务器编辑 `.env` 里的 `TAB_USERNAME` 或 `TAB_PASSWORD`，保留原主密钥。执行 `docker compose up -d --force-recreate --wait backend`，使用新密码登录后在设备列表撤销旧会话 |

> [!WARNING]
> 修改密码不会自动注销现有设备。不要用 `docker compose down -v` 做常规升级，该命令会移除项目的数据卷。不要在升级时重新生成主密钥。

## 常见问题

| 现象 | 先检查这里 |
| --- | --- |
| 提示找不到清单文件 | 确认已解压并选中了直接包含 `manifest.json` 的文件夹。不要选择 ZIP 或它的上级目录 |
| 新标签页还是原来的页面 | 检查 My Tab 是否启用、Chrome 是否已保留更改，以及其他扩展是否也在接管新标签页 |
| 收藏夹没显示书签 | 切回 **本机书签**，点 **读取本机书签** 重新授权。父文件夹只列直属网址，可切到子文件夹或 **全部书签** |
| 新电脑只看见部分内容 | 确认两台电脑用同一个后台和账号。本机书签需手动导入，快捷方式需选 **同步到云端**。稍后查看、排序、固定目录和壁纸留在本机 |
| 后台域名只显示一行 JSON | 使用模板时属于正常现象。请在 Chrome 新标签页的设置中登录 |
| 服务端健康，本机却无法连接 | 检查证书、站点授权和根地址。远程必须 HTTPS，HTTP 只支持 `localhost` 和 `127.0.0.1`，两者都指浏览器所在电脑 |
| 登录出现 401 或 429 | 401 时核对凭据和会话有效期。429 时暂停尝试，等 5 分钟后再试 |
| 代理返回 404 或 502 | 在宿主机先查 `http://127.0.0.1:8765/api/health`。核对代理是否保留 `/api/`、容器网络是否可达以及 `docker compose ps` 的状态 |
| 提示另一台设备已修改 | 先复制未保存的输入，刷新核对最新记录，尤其要确认累计实付，避免重复记账 |
| 探针一直没有数据 | 看服务日志、配置文件属主和 `600` 权限，核对域名、令牌和系统时间。重新生成令牌后需同步替换目标机器的 JSON 并重启探针 |

<details>
<summary>开发者 · 运行测试和打包</summary>

在 macOS 或 Linux 的独立源码目录中准备 Python 3.13+ 和 Node.js 22。已有虚拟环境时可以跳过前两条命令。

```sh
python3 -m venv server/.venv
server/.venv/bin/python -m pip install -r server/requirements.lock.txt
server/.venv/bin/python -m pytest server -q
npm ci
npx playwright install chromium
npm run test:browser
python3 scripts/package.py
```

浏览器测试使用独立的 Chromium 资料和临时数据库。云端联调用的测试副本预授予本机后台和书签权限。免登录场景使用原始权限清单，正式扩展按需申请。可通过 `TAB_TEST_PYTHON` 和 `CHROMIUM_EXECUTABLE` 指定可执行文件。截图在 `output/playwright/`，源码包仅包含[打包清单](scripts/package.py)列出的文件。

</details>

## 项目来源

标签页管理功能基于 Zara Zhang 的 [Tab Out](https://github.com/zarazhangrui/tab-out) 改造。原项目的版权及许可声明见 [LICENSE.tab-out](LICENSE.tab-out)，该文件仅适用于原项目。
