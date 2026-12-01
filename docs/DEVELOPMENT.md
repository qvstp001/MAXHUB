# MAXHUB 开发交接

本文与 `0.3.0` 同步，用于在另一台电脑上直接接手。产品要求不依赖此前聊天记录。

## 已确定的方向

用户在 fnOS NAS 上用 Docker 管理本地保存的网盘 STRM。NFO、poster、fanart、thumb 和演员头像已刮削好。网页仅局域网使用，不需要密码。播放使用通用 Emby302 反代，同时保留既有 LitePan 协议兼容，不下载或转码视频。

媒体从演员、厂商、影片标签和文件夹交叉浏览；界面参考 Peach 的桌面交互，控制依赖与页面请求规模。当前只验证桌面端，后续独立做 App，网页接口应可复用。

目前组合筛选、目录树、演员/厂商资料页和影片详情已经完成。已完成 NAS/LitePan 的有限读取诊断；真实影片已在无界面静音 Chrome 中成功解码，外部播放器应用内播放仍未验收，不要把模拟接口检查或 Range 成功当作应用内播放成功。

0.3.0 新增演员收藏与自定义影片清单：演员资料页收藏、收藏总览、清单新建/改名/删除、详情页加入/移除和创建并加入。侧边栏只提供「收藏」入口，不展开演员或清单；文件夹从媒体库筛选条进入。收藏资料保存于同一 SQLite 数据卷，独立于可重建索引；清单影片查询仍通过 catalog 分页与组合筛选。收藏页演员卡片不提供取消按钮，需进入演员资料页切换收藏。

## 新电脑开始

安装 Git、Python 3.12 或以上。Node.js 22 或以上仅用于地址测试和浏览器验收，应用运行不需要 Node.js。容器测试需 Docker Engine 或 Podman。

```sh
git clone https://github.com/qvstp001/MAXHUB.git
cd MAXHUB
git switch main
git pull --ff-only
python -m venv .venv
```

Windows PowerShell：

```powershell
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe tests/preview.py
```

Linux/macOS：

```sh
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python tests/preview.py
```

打开 `http://127.0.0.1:18096`。这是独立虚构馆藏，不会扫描真实媒体；资料写在被忽略的 `.test-data/preview-profiles/`。停止时按 Ctrl+C。

真实目录调试要显式配置环境变量。应用不会自动读取 `.env`，`.env` 仅供 Compose 使用。PowerShell 示例：

```powershell
$env:DATA_DIR='./data'
$env:LIBRARY_ROOTS='D:/Media/strm'
$env:PUBLIC_URL='http://127.0.0.1:8099'
$env:HOST='127.0.0.1'
.\.venv\Scripts\python.exe -m maxhub
```

真实媒体只读处理，开发优先使用虚构预览。不要复制旧电脑的 `.venv`、凭据或缓存到仓库。

## 代码入口

| 路径 | 职责 |
| --- | --- |
| `maxhub/__main__.py` | 环境配置、服务启动和扫描调度 |
| `maxhub/server.py` | HTTP/JSON、图片、播放链接和通用 Emby 兼容接口 |
| `maxhub/store.py` | SQLite、配置、旧状态和数据迁移 |
| `maxhub/catalog.py` | 分页摘要、字段索引、目录索引、资料页聚合 |
| `maxhub/collections.py` | 演员收藏、自定义清单、清单影片关系与分页 |
| `maxhub/scanner.py` | STRM/NFO/图片解析、增量扫描和稳定 ID |
| `maxhub/artwork.py` | 受限并发、WebP 缩略图缓存 |
| `web/app.js` | 页面、列表、资料页与导航 |
| `web/browse-state.js` | 规范地址、组合条件、兼容旧链接 |
| `web/filter-picker.js`、`web/folder-browser.js` | 按需筛选和目录树 |
| `web/movie-detail.js` | 详情、剧照、资源选择、播放按钮 |
| `web/collections.js`、`web/collections.css` | 收藏侧栏、总览、清单编辑与影片收纳 |
| `web/styles.css`、`catalog-controls.css`、`profiles.css` | 基础、筛选/目录、资料/详情样式 |
| `tests/` | 单元/HTTP、虚构资料、桌面交互、容器检查 |

网页无需构建。新增脚本或样式时要同步 `server.py` 的静态文件白名单与 `index.html`。API 的参数语义和数据兼容由服务端负责。

## 验证

本地原生播放器控制栏优化待用户验收，尚未发布或部署NAS。仅增加自有`web/player.js`、`player.css`，服务只扩展两项静态白名单，播放API/CSP/302和浏览器解码保持。新增`node tests/desktop_player_controls.cjs`验证无CORS虚构跨端口双302、真实H.264/AAC、拖动松手提交、键盘、全屏、字幕和偏好。`python tests/player_preview.py`提供本机18098预览，自带40秒虚构图形静音视频，无需FFmpeg，数据在忽略的`.test-data/native-player-preview`；不连接NAS或真实媒体。

将下面的 `python` 替换为虚拟环境 Python，或先激活环境：

```sh
python -m unittest discover -s tests -v
node tests/browse_state.test.cjs
git diff --check
```

浏览器验收使用开发依赖，不加入容器。可安装到被忽略的目录：

```sh
npm install --prefix .test-data/browser-tools playwright
```

PowerShell 终端一启动虚构服务：

```powershell
.\.venv\Scripts\python.exe tests/desktop_fixture.py
```

终端二：

```powershell
$env:NODE_PATH=(Resolve-Path '.test-data/browser-tools/node_modules').Path
$env:PLAYWRIGHT_BROWSER_CHANNEL='msedge'
node tests/desktop_browse.cjs
node tests/desktop_profiles.cjs
node tests/desktop_collections.cjs
node tests/desktop_sources.cjs
node tests/desktop_playback.cjs
node tests/desktop_extras.cjs
node tests/desktop_detail_layout.cjs
node tests/desktop_appearance.cjs
node tests/desktop_actors.cjs
node tests/desktop_actor_sources.cjs
```

Linux/macOS 可用 `NODE_PATH="$PWD/.test-data/browser-tools/node_modules"`；未安装 Edge 时，通过本地 Playwright CLI `node .test-data/browser-tools/node_modules/playwright/cli.js install chromium` 安装测试浏览器，并清除 `PLAYWRIGHT_BROWSER_CHANNEL`。脚本仅使用 1440 × 1000、1100 × 800 桌面窗口，地址默认 `http://127.0.0.1:18099`，可用 `MAXHUB_TEST_URL` 指定。失败截图在 `artifacts/`，不用提交。

收藏 API：`GET/POST /api/favorites/actors`；POST 使用 `{name,favorite}`。`GET/POST /api/lists` 查询或创建清单；`GET/POST /api/lists/{id}` 查询、改名 `{name}` 或删除 `{delete:true}`；`POST /api/lists/{id}/movies` 使用 `{movie_id,included}` 加入或移除。所有列表均分页、每页最多 100 项；清单查询支持 `search` 与 `movie_id`（返回 included）。影片查询新增 `list` 参数，地址同样保留此条件。不存在的清单返回 404，不回退显示全库。

容器验收：

```sh
python tests/container_smoke.py prepare .test-data/container-smoke/media
docker build -t maxhub:test .
docker run -d --name maxhub-test --cap-drop ALL --security-opt no-new-privileges:true --publish 127.0.0.1:18097:8099 --env PUBLIC_URL=http://127.0.0.1:18097 --env SCAN_INTERVAL=0 --env LIBRARY_ROOTS=/media --mount type=bind,src=<虚构媒体目录的绝对路径>,dst=/media,readonly --mount type=volume,src=maxhub-test-data,dst=/data maxhub:test
python tests/container_smoke.py check http://127.0.0.1:18097
docker restart maxhub-test
python tests/container_smoke.py check http://127.0.0.1:18097 --expect-persisted
docker exec maxhub-test python -m maxhub.healthcheck
docker stop maxhub-test
docker rm maxhub-test
```

测试卷保留便于后续恢复验证。不要删除真实应用数据卷。Podman 可使用对应同名命令。

## 发布与回退

源码仓库：[qvstp001/MAXHUB](https://github.com/qvstp001/MAXHUB)。唯一部署分发产物为 [GHCR Docker 镜像](https://github.com/qvstp001/MAXHUB/pkgs/container/maxhub)：`ghcr.io/qvstp001/maxhub`。GitHub Actions 的 `Publish Docker image` 在 `main` 推送或 `v*` 标签时运行。版本标签标记源码与镜像，不创建 GitHub Release、安装包或额外发布附件。

流程先执行 Python 和地址测试，再构建镜像、启动虚构只读媒体容器、验证 302 和数据持久化，通过后才推送。`main` 发布 `latest` 和 `sha-<前七位>`；`v0.3.0` 发布 `0.3.0` 与对应 SHA 标签。发布凭据来自 Actions 的 `GITHUB_TOKEN`，新电脑不需要复制密码或在代码里保存 token。

修改版本时同步 `maxhub/__init__.py`、`.env.example`、README、CHANGELOG，再在获准发布后推送主分支和未使用的版本标签。到 Actions 确认成功，不能只凭 Git 推送成功判断镜像已发布。GHCR 首次建立的软件包可能需要在包设置中设为 Public，确认匿名拉取正常。

PR 仅针对当前轻量版的 `requirements.txt`、Dockerfile、原生网页和现有 Actions 评审。旧 Peach 前端、uv 锁文件和已移除工作流的依赖更新应关闭，不重新引入旧框架。README 负责部署入口，日常操作放在 `docs/USAGE.md`，浏览 API 放在 `docs/API.md`。

NAS 部署读 README。升级前停止容器并备份整个数据卷；固定版本或 SHA 镜像有利于回退。若新版写入了数据库结构，回退应结合升级前的数据备份，不只换镜像。

旧 Peach 主分支保存在 `archive/peach-before-maxhub-0.2.0`，其数据库和运行方式与 MAXHUB 独立。仅需查看旧界面时用该分支或提交 `a9bd476bdb61cf83f753e0e10ee52f2460e92953`，不要把完整旧框架重新并入轻量实现。

## 下一步

1. 在 fnOS 上用只读真实媒体目录验收扫描、中文路径、NFO 图片、多来源与资料数量；备份数据卷。
2. 配置实际反代项目的 Emby 上游与播放入口，验证多资源、签名地址和播放器；不要将临时网盘链接持久化。
3. 观察 NAS 实际首屏和图片耗时，再按数据量优化；现有一万部合成基准不能替代 NAS 测试。
4. 按实际需要考虑搜索分组建议和桌面表格，参考 `docs/desktop-ui-review.md`。不默认扩展新的大功能。
5. App 阶段再确定平台与界面框架，复用已有分页、资料、目录、图片及播放接口。

本机目录、测试端口和旧聊天均不是项目依赖。接手时先检查 `git status`、当前分支、最近提交、Actions 与上述测试，再开始修改。

网页播放验收 `desktop_playback.cjs` 内嵌 FFmpeg 生成的蓝色静音 H.264/AAC 合成片段，并临时启动仅监听本机的 HTTP Range 服务；通过虚构 STRM 和两次 302 测试浏览器实际解码、拖动/暂停、无自动播放、错误提示、关闭与资源切换清理。不连接 NAS 或网盘。播放器只设置原生 `<video>` 的地址，不添加跨域属性，不依赖视频框架或 FFmpeg 运行依赖。

头像和字幕分别位于 `maxhub/portraits.py`、`maxhub/subtitles.py`，共享有大小、时间和并发限制的 `remote.py`。文本字幕转换使用保留自归档 Peach 的 `texttracks.py`。无 httpx/BeautifulSoup/FFmpeg 运行依赖。`web/portraits.js` 与 `web/subtitles.js` 管理桌面控件及异步失效。`test_extras.py` 使用虚构提供商；`desktop_extras.cjs` 使用虚构网络响应和合成视频检查真实 WebVTT 字幕轨，不连接源站或 NAS。实际公网接口诊断与自动回归分开。来源约定见 [SOURCES.md](SOURCES.md)。

详情布局专项 `desktop_detail_layout.cjs` 覆盖1440/1100明暗主题、大横幅占据主要宽度、右侧NFO资料独立滚动及键盘操作、长标题、空封面、不可用资源、播放按钮可达和目录折叠。`desktop_fixture.py` 以Pillow生成几何图形封面和头像用于视觉验收，均为测试数据，未引入运行资产或新依赖。

外观专项 `desktop_appearance.cjs` 覆盖1440/1100首页控件精简、横幅/海报图片及比例切换、不重复查询列表、刷新恢复、九个主题选项、键盘选择、系统明暗变化和密度保存。主题预览通过 DOM 样式属性设置，不放宽页面的 CSP；检查浏览器控制台与 API 零写入。

设置专项 `desktop_sources.cjs` 覆盖1440/1100媒体来源添加、移除、重复、无效路径与刷新恢复，以及通用Emby302地址/端口、新库可填、旧配置只读保留直到保存、切换后清除旧替换规则、HTTPS/IPv6/路径/默认端口、非法输入拒绝及清空恢复直连。启动本机临时转发反代验证实际签名GET/HEAD302，检查原STRM不变；只使用虚构目录和地址，不连接Hills/LitePan/NAS。沿用原设置API，不改数据库或服务协议。

演员管理 `desktop_actors.cjs` 自动启动两套独立虚构服务/数据库并清理进程，不依赖已运行的18099服务；本机Python默认使用.venv，可用MAXHUB_PYTHON指定。覆盖1440/1100批量选择/停止/明细、真实上传/错误图片、真实合并预览与确认、头像/收藏/别名及重扫；Gfriends批量传输模拟，不访问公网。持久别名表与原始metadata分离，扫描重建索引时通过actor_aliases归一化；上传经Pillow验证后写/data/portraits。


## 多来源头像与中文匹配

用户新增授权 Gfriends 以外的演员头像来源和中文姓名匹配，取代早期只限Gfriends的范围；仍不扩展整套人物简介/影片资料刮削或订阅。`actor_names.py` 使用纯Python `opencc-python-reimplemented`（0.1.7 wheel约0.46MiB）和官方OpenCC日文字形字典；数据与Apache-2.0许可证在`maxhub/name_data`，必须随容器复制，不能放在被忽略的data目录。来源参考和边界见[ACTOR_SOURCES.md](ACTOR_SOURCES.md)。

`actor_sources.py` 独立解析AVBase的Next.js人物对象、Minnano的Person结构和人物表格，不接收任意URL、不导入作品列表。固定HTTPS页面/头像主机逐跳验证，页面2MiB、图片8MiB；人物记录缓存一天，每来源串行间隔一秒，失败退避五分钟（404允许下一字形）。`portraits.py` 管理Gfriends中文转换、只在搜索显示近似姓名、内存候选、同源预览和持久匹配。批量CAS同时保护头像与匹配规则；规则与本地actor_aliases相互独立，合并在同一事务迁移。

`test_actor_sources.py` 使用虚构来源页面测试中文/字形、同名歧义、近似候选、结构限定、固定来源、预览重用与失效、确认/重启/合并/清除、自动回退、404与403退避、并发手动头像保护。`desktop_actor_sources.cjs` 自动启动独立虚构库，`MAXHUB_FIXTURE_PORTRAITS=1`仅在测试入口注入虚构传输，实际走HTTP/Pillow/SQLite；覆盖1440/1100候选预览、确认、规则清除、刷新、迟到搜索与批量来源，不访问NAS/公网。

2026-11-29独立公网探针使用公开文档中的示例姓名（非馆藏）：中文「三上悠亚」成功匹配AVBase「三上悠亜」，头像5243B、125×125可解码；Minnano返回访问限制，只验证失败提示与回归解析，不声明该站当前可用。未连接NAS、未进行真实馆藏刮削；发布部署需按当前授权范围另行执行。


本轮本机验收：66项服务测试全部通过；后续姓名括号候选/错误提示的小调整又通过8项来源专项与11项头像/字幕专项。地址测试、JavaScript语法、diff检查通过；十套桌面脚本browse/profiles/collections/sources/playback/extras/detail_layout/appearance/actors/actor_sources通过（1440×1000、1100×800，播放脚本还含原生合成视频实际解码）。播放/字幕测试补上搜索防抖完成后的等待，避免检索切页时过早打开详情产生竞态。新演员候选区域两个桌面截图已目视复核。此机无Docker/Podman，未构建或发布新镜像；本轮未推送Git、未连接或部署NAS。

2026-11-30通用反代本机验证：地址测试、JavaScript语法与diff检查通过；设置专项1440×1000/1100×800通过，含独立本机转发代理GET/HEAD签名302及原STRM保持。原生播放专项实际H.264/AAC解码、Range、跳转与清理通过；外观专项两桌面尺寸通过，设置截图已目视复核。仅前端/测试/文档修改，无服务或数据库变更，因此未重复全量Python测试。Edge本机启动失败后改用Chrome完成；未进行Hills实机联调、NAS连接、镜像构建或发布部署。


## 通用 STRM 路径与外部 Emby 库

通用网页连接现在保存 `playback_mode=strm`，`proxy_url` 仅保存 origin；播放URL先指向本应用，再通过 `source()` 返回保留原路径/令牌/查询的 STRM URL。另一套Emby库的 `/emby302/Videos/{MAXHUB-ID}/stream` 并不识别本应用ID和签名，不能以转发到自身的模拟代理作为唯一验收。原 `proxy` 模式和环境初始化语义保留，支持专门对接本库的反代；旧设置不自动迁移。

`test_app.py` 新增实际独立HTTP服务复现外部Emby401、STRM GET/HEAD302、服务origin规范化、重启/密钥/媒体文件保持，并覆盖IPv6和带路径签名的令牌不被覆盖。设置桌面专项同样使用独立拒绝Emby请求的服务，验证两次真实302并检查来源文件不变；真实云盘链接不放测试或公开文档。

本轮本机68项服务测试全部通过；设置专项1440/1100、原生合成视频播放、外观专项、地址/JS语法/diff检查通过。新增回归覆盖跨库401与STRM真实路径。用户提供示例另在独立NAS测试库做限量静音检查，确认302→302→206及1920×1080解码4帧、error0与关闭清理；未保存真实画面、URL或令牌，也未改生产库。真实样例不纳入公开测试数据。修复已于2026-12-01经用户验收通过，获准发布Git/GHCR并备份后部署；真实样例与私有验收记录不随源码发布。


## 已删除资源同步与默认排序

`Scanner.prune_deleted` 仅在单来源完整遍历后执行，前后确认来源存在且可读，只清除 `FileNotFoundError` 证实缺失的资源；目录失败保留原记录，解析失败但文件存在则保留异常。`Store.remove_resources` 在同一写事务中清理资源/文件夹和无剩余资源的影片/catalog/facets，批量限制500参数；个人表和媒体文件不删除。全部当前来源成功后再清理不在来源配置中的残留索引。扫描状态新增removed计数，设置页摘要显示。

前后端默认排序统一为现有 `title`（code COLLATE NOCASE升序），规范地址省略默认title，显式added等参数保留。`test_app.py`覆盖删除/多资源/重导入恢复/来源掉线及清理期间掉线/移除来源文件保持；`desktop_library_sync.cjs`两桌面真实删改虚构STRM，检查列表/404/清理摘要/个人记录恢复及默认排序。只使用受.test-data路径检查保护的虚构文件。

本轮72项服务测试通过；地址/JS/diff、九套桌面脚本通过（library_sync、browse、profiles、collections、sources、playback、extras、detail_layout、appearance，1440/1100及合成视频解码/WebVTT）。新增清理桌面用例先等待本轮扫描finished变更并从Node轮询API状态，避免在索引重导入尚未完成时提前断言。独立验收站只读两桌面通过，默认番号顺序与失效卡片清除已核对；用户已于2026-12-01验收通过，发布时以GitHub Actions和部署现场的最终回执为准。
