# MAXHUB

面向 **fnOS NAS、Docker 和局域网单用户**的轻量 STRM 媒体库。读取本地已刮削的 NFO、海报和演员头像，按 STRM 的真实播放路径连接设备上的播放器。

[![Docker image](https://github.com/qvstp001/MAXHUB/actions/workflows/publish-image.yaml/badge.svg)](https://github.com/qvstp001/MAXHUB/actions/workflows/publish-image.yaml)
[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue)](LICENSE)

[Docker 镜像 / Packages](https://github.com/qvstp001/MAXHUB/pkgs/container/maxhub) · [使用指南](docs/USAGE.md) · [更新记录](CHANGELOG.md) · [开发交接](docs/DEVELOPMENT.md)

## 能做什么

- 按演员、厂商、标签和目录浏览；支持搜索、组合筛选、分页与横竖封面，默认按番号升序。
- 演员与厂商资料页、演员收藏、自定义影片清单。
- 本地海报、剧照、演员头像及按需缩略图缓存；支持 Gfriends、AVBase、Minnano 多来源头像补全、中文姓名转换、候选确认与批量刮削；可上传自定义头像、手动合并演员别名。
- 迅雷、SubtitleCat 字幕搜索、按语言缓存和下载，网页原生字幕及时间偏移。
- 多个 STRM 资源按影片归并，增量扫描与定时扫描；扫描同步已删除资源，最后一个资源删除后清除影片索引，保留个人记录。
- 反代所需的 Emby 兼容接口、签名 302 播放链接、带统一控制栏的网页原生播放、PotPlayer、mpv 和 M3U。

网页无需密码，适合局域网使用。来源目录只读；不改写 NFO、不移动媒体，不下载、代理或转码视频。界面以桌面使用为主。

## Docker 部署

项目**只发布 Docker 镜像**，通过 GitHub Packages / GHCR 分发，不维护 GitHub Releases 或安装包。当前稳定版本为 **0.3.0**。

### 1. 准备配置

下载 [compose.ghcr.yaml](compose.ghcr.yaml) 和 [.env.example](.env.example)，放到同一目录，将 `.env.example` 复制为 `.env`。也可在 NAS 终端执行：

```sh
mkdir -p maxhub
cd maxhub
curl -fsSLO https://raw.githubusercontent.com/qvstp001/MAXHUB/main/compose.ghcr.yaml
curl -fsSL https://raw.githubusercontent.com/qvstp001/MAXHUB/main/.env.example -o .env
```

编辑 `.env`，按 NAS 实际路径和局域网地址填写：

```dotenv
MEDIA_PATH=/vol1/1000/media/strm
MAXHUB_PORT=8099
MAXHUB_IMAGE_TAG=latest
MAXHUB_DATA_VOLUME=maxhub-data
PUBLIC_URL=http://192.168.1.10:8099
PLAYBACK_PROXY_URL=
SCAN_INTERVAL=1800
LIBRARY_ROOTS=[]
```

默认端口为 8099，媒体来源为空。`MEDIA_PATH` 供后续只读挂载使用；`PLAYBACK_PROXY_URL` 保留专用 Emby 反代的旧初始化语义，留空使用 STRM 原地址。通用播放服务请启动后在「设置 → 通用 STRM 播放连接」填写地址和端口（例如 `11510`）；只替换 STRM 的服务 origin，保留真实路径和令牌。`SCAN_INTERVAL=0` 关闭定时扫描；已有来源时启动扫描一次，没有来源时不扫描。

### 2. 启动

```sh
docker compose -f compose.ghcr.yaml pull
docker compose -f compose.ghcr.yaml up -d
```

打开 `.env` 中的 `PUBLIC_URL`。首次使用在「设置 → 媒体来源」输入容器内的目录并点击「添加来源」；已有来源可逐项移除。飞牛 Docker 的 Compose 项目也可使用同一份配置。端口被占用时，同时修改 `MAXHUB_PORT` 和 `PUBLIC_URL`。

Compose 默认只挂载数据卷。添加媒体前，在飞牛容器配置中增加只读文件夹挂载，或启用 Compose 中注释的 `MEDIA_PATH:/media:ro` 行，再在网页填写 `/media`；也可挂载为 `/movies` 等其它路径并填写对应路径。网页不会创建宿主机挂载。

索引、收藏、清单和设置保存在数据卷 `/data`。容器以 UID/GID `10001:10001` 运行，需要对宿主机媒体目录拥有读取和目录遍历权限；只读挂载不会自动授予这些权限。权限不足时，在 NAS 上授予容器运行用户所需的读取权限，媒体挂载保持只读。环境变量仅用于首次初始化；网页保存的媒体来源和播放设置会在重启后保留。

### 3. 更新

先备份数据卷，在 `.env` 中设置目标镜像版本，再运行：

```sh
docker compose -f compose.ghcr.yaml pull
docker compose -f compose.ghcr.yaml up -d
```

更新时保留 `MAXHUB_DATA_VOLUME` 和容器内媒体挂载路径。已有 QMaxHub 数据迁移、多目录挂载及备份方法见[数据与升级](docs/USAGE.md#数据与升级)。

已有容器显式设置的 `PORT`、端口映射和环境变量会继续保留。采用 8099 时同步调整主机和容器端口，并检查 `PUBLIC_URL`；媒体来源可在网页清空，不需要删除数据卷或重置收藏。`0.3.0` 固定标签保留对应版本，使用 `latest` 获取主分支的默认值修复。

## 镜像与版本

| 标签 | 用途 |
| --- | --- |
| `ghcr.io/qvstp001/maxhub:0.3.0` | 当前稳定版本，推荐部署 |
| `ghcr.io/qvstp001/maxhub:latest` | 跟随 `main`，通过测试后更新 |
| `ghcr.io/qvstp001/maxhub:sha-<提交前七位>` | 固定某次构建，便于定位与回退 |

镜像由 [GitHub Actions](https://github.com/qvstp001/MAXHUB/actions/workflows/publish-image.yaml) 完成服务测试、容器构建、302 协议和数据持久化检查后推送。版本 Git 标签用于标记源码和镜像，不创建 GitHub Release。

## 文档

- [使用指南](docs/USAGE.md)：收藏、清单、目录、媒体布局、通用 STRM 播放配置及数据迁移。
- [开发交接](docs/DEVELOPMENT.md)：本地开发、测试与 Docker 镜像发布。
- [浏览接口](docs/API.md) · [验证记录](docs/validation.md) · [桌面交互说明](docs/desktop-ui-review.md)。

当前已验证虚构媒体下的服务、Docker/Podman 容器和 1440/1100 像素桌面交互。已完成 fnOS/LitePan 现场有限字节的 302 与 Range 206 诊断；真实影片的浏览器解码和外部播放器应用内播放仍需实机验收。

## 开源与来源

项目保留原仓库及 [Peach](https://github.com/peach-mitao/peach) 的版权与 [AGPL-3.0-or-later 许可证](LICENSE)。桌面交互参考 Peach，轻量版使用 Python、SQLite、Pillow 和原生 JavaScript，无前端构建步骤。旧 Peach 版本保留在 Git 历史和归档分支，详见[开发交接](docs/DEVELOPMENT.md)。
