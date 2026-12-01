# MAXHUB 浏览接口

`/api/movies` 默认 `sort=title`（番号升序），仍支持显式 `sort=added|date|score`；现在返回分页摘要 `{items,total,page,limit}`；详情使用 `/api/movies/{id}`。如有使用旧版完整列表响应的外部脚本，需要改用分页和详情接口。

组合筛选接口示例：`/api/movies?actor=演员名&studio=厂商名&tag=标签一&tag=标签二&root=/media&folder=分类&recursive=0`。重复 `tag` 表示交集，最多 20 项。`recursive=0` 仅查看直属影片，默认 `1` 包含子目录。目录接口 `/api/folders` 额外返回 `selected` 和 `ancestors`；节点含 `name`、`count`、`direct_count`、`has_children`，支持 `search`、`page`、`limit`。

资料页接口 `/api/entities?kind=actor&name=演员名` 或 `kind=studio` 返回影片数、可用影片数、资源数、年份和关联筛选项；每类关联项最多 8 个，其余通过通用筛选器查找。统计仅查询数据库索引，资源可用指扫描时的本地文件状态。详情资源新增相对于来源根目录的 `folder`，可用于目录跳转；剧照 `?size=preview` 返回最大 320 × 200 的 WebP 缩略图。

演员收藏和清单 API 见 [开发交接](DEVELOPMENT.md#验证)。播放对接范围见 [使用指南](USAGE.md#通用-strm-播放连接)。

`GET /api/settings` 返回媒体来源 `roots`。`POST /api/settings` 可提交 `{"roots":["/movies","/tv"]}`，最多 32 个容器内绝对目录；提交 `{"roots":[]}` 可清空。目录需要已挂载、存在且可读取和遍历。扫描期间修改来源返回 400；目录校验失败时整次设置保持原值。保存来源后不会自动扫描，后续手动扫描或定时扫描使用新来源。环境变量仅用于首次初始化，网页保存的值在重启后优先使用。

通用 STRM 服务使用 `POST /api/settings` 的 `playback_mode:"strm"` 与 `proxy_url`（HTTP(S) 服务地址）。服务端将入口规范为 origin；`/emby302` 等输入路径不会被追加到播放请求。`source()` 在内存中仅替换原 STRM 的 scheme/netloc，保留原始路径、令牌、查询和片段，忽略旧提供商的 rewrite/token 覆盖规则。网页仍只显示地址与端口，保存时同次清空 `rewrite_from`、`rewrite_to`、`strm_token_origin`、`strm_token`；两项留空改为 `playback_mode:"direct"`、`proxy_url:""` 并清空这些规则。

`POST /api/movies/{id}/play` 在 `direct`/`strm` 模式返回 MAXHUB `public_url` 下的签名 `/Videos/{id}/stream`，GET/HEAD随后302到对应STRM地址，不将MAXHUB影片ID发给另一媒体库。网页、PotPlayer/mpv与M3U共用该链接。原 `playback_mode:"proxy"` 继续保留专用Emby兼容反代语义（包含路径前缀），并作为 `PLAYBACK_PROXY_URL` 的旧初始化语义保持；这类反代的上游必须是同一MAXHUB库。已有配置不自动迁移，需在新网页保存后切换STRM模式。API Key/签名密钥/历史票据和数据库结构不变。

旧 STRM 令牌兼容：`POST /api/settings` 可提交 `strm_token_origin`（HTTP(S) origin，不带路径）和 `strm_token`（LitePan `lpk_strm_…` 令牌）。省略令牌字段保留原值，空字符串移除；GET 只返回 origin 和 `strm_token_configured` 布尔值。原始 STRM 不变，签名播放与 Emby 元数据共用替换后的地址。网页原生播放器直接使用 `/api/movies/{id}/play` 的 `url`；不新增视频流接口。

头像：`POST /api/portraits` 接受 `{name,query}`，`name` 必须为馆藏演员，`query` 为可选匹配艺名；`{name,reset:true}` 恢复本地头像。`GET /api/portraits/job` 查询批量进度，POST `{}` 补全缺失头像，POST `{cancel:true}` 停止。头像通过内容哈希的 `/api/portraits/{hash}.webp` 返回，演员相关响应使用缓存 URL。

字幕：`GET /api/subtitles/search?source=xunlei|subtitlecat&q=...&offset=0` 每页六项，offset 以六递增、最多60项；`GET /api/subtitles/files?source=...&id=...` 取得可选语言。`GET /api/movies/{id}/subtitles?resource_id=...` 返回该资源的已缓存字幕、selected 和 delay。POST 同一路径提交 `{resource_id,source,id,index}` 下载并选择，或 `{resource_id,saved_id,delay}` 选择缓存／调整偏移，或 `{resource_id,off:true}` 关闭。只允许本影片的资源与字幕。

字幕响应的 `url` 是同源 WebVTT，`download` 返回原始格式的附件。新增数据表 actor_portraits、resource_subtitles、selected_subtitles，不修改原电影/资源/收藏/密钥。来源下载固定 HTTPS 主机，逐跳验证且限制体积，不接受任意文件地址。


## 演员管理扩展

- `POST /api/portraits/job`：`{mode:"missing"|"all",names?:[姓名]}`。省略 names 处理全部演员，指定时为1–100位；custom头像不会被批量覆盖。`{cancel:true}` 停止。GET同一路径返回running、processed、updated、skipped、missing与最多20条errors。
- `POST /api/portraits/upload`：`{name,image}`，image为不带data前缀的Base64。只接受JPEG/PNG/WebP，最多6MiB与1200万像素；上传端点请求体上限9MiB，其余JSON端点仍为64KiB。返回同源WebP地址与`portrait_source:"custom"`。
- `POST /api/actors/merge`：`{target,names:[姓名],preview:true}`只预览主姓名、待合并姓名与去重影片数；省略preview或传false执行原子合并。需至少两个不同的现有演员组，一次names最多100项。影片索引、收藏和覆盖头像归于主姓名，源metadata/媒体不改写。
- 演员entity新增`aliases`，`portrait_source`为Gfriends或custom；旧演员名筛选/资料链接自动解析为主姓名，别名可搜索。新增持久表`actor_aliases(alias,canonical,added)`，`actor_portraits`新增source字段，旧缓存按Gfriends迁移。备份应保留整个/data。

## 多来源演员匹配

- `POST /api/portraits` 扩展 `{name,query?,source?}`，source 为 `auto|gfriends|avbase|minnano`。旧客户端省略来源仍使用 Gfriends；网页显式选择 auto。自动获取只接受唯一的姓名/字形/来源别名匹配，有歧义返回400。
- `GET /api/portraits/search?name=本地演员&q=匹配姓名&source=auto` 返回 `{results,errors}`，候选包括来源、姓名、别名、exact、candidate 与同源 preview。仅显式搜索提供近似候选；搜索本身不改变头像和匹配规则。每次至多8个Gfriends、1个AVBase、4个Minnano候选。
- `GET /api/portraits/preview?candidate=...` 返回受限下载并经Pillow验证的WebP。候选只在服务内存保存30分钟，最多200项，重启失效；浏览器不能提交远程URL。选用 `POST /api/portraits {name,candidate}`；candidate仅适用于其本地演员/手动合并后的演员。
- 获取或确认成功后，头像与匹配规则在同一数据库事务写入。演员响应新增 `portrait_match:{source,label,query}`；`portrait_source` 可为 Gfriends、AVBase、Minnano、custom。`POST /api/portraits {name,forget:true}` 清除规则但保留头像，reset继续只移除头像覆盖。
- 批量 `POST /api/portraits/job` 支持 source；auto优先复用保存的人物身份，再依次尝试三种来源。来源暂不可用不会把保存的人物换成另一个猜测。批量保存时同时比较头像和匹配规则快照，不覆盖中途的手动修改；自定义头像始终跳过。
- 新表 `portrait_matches(name,match,updated)` 独立于NFO和本地演员合并别名；保存来源人物ID、匹配词与少量公开头像资料，手动合并时优先主姓名规则。缓存/规则均只存于/data，备份需包含整个数据目录。

## 扫描清理结果

`GET /api/scan` 的扫描结果增加 `removed_resources`、`removed_movies`。只有来源目录遍历完成、重新确认目录可读且具体文件 `stat` 返回不存在时，才删除资源的数据库索引；不存在资源后才删除影片/分类/目录索引。成功完成全部当前来源扫描后还会清除已经移除来源的资源索引。目录掉线、权限/遍历失败不会触发该目录清理；现存文件解析失败仍保留为不可用资源。

删除浏览索引不删除媒体、头像或字幕文件，不删除独立的个人状态、演员收藏、清单定义/归属及字幕选择；重新导入沿用稳定 ID 后可恢复关联。被清理影片的详情返回404，分页/统计/演员与目录查询不再包含该影片。
