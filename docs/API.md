# MAXHUB 浏览接口

`/api/movies` 现在返回分页摘要 `{items,total,page,limit}`；详情使用 `/api/movies/{id}`。如有使用旧版完整列表响应的外部脚本，需要改用分页和详情接口。

组合筛选接口示例：`/api/movies?actor=演员名&studio=厂商名&tag=标签一&tag=标签二&root=/media&folder=分类&recursive=0`。重复 `tag` 表示交集，最多 20 项。`recursive=0` 仅查看直属影片，默认 `1` 包含子目录。目录接口 `/api/folders` 额外返回 `selected` 和 `ancestors`；节点含 `name`、`count`、`direct_count`、`has_children`，支持 `search`、`page`、`limit`。

资料页接口 `/api/entities?kind=actor&name=演员名` 或 `kind=studio` 返回影片数、可用影片数、资源数、年份和关联筛选项；每类关联项最多 8 个，其余通过通用筛选器查找。统计仅查询数据库索引，资源可用指扫描时的本地文件状态。详情资源新增相对于来源根目录的 `folder`，可用于目录跳转；剧照 `?size=preview` 返回最大 320 × 200 的 WebP 缩略图。

演员收藏和清单 API 见 [开发交接](DEVELOPMENT.md#验证)。播放对接范围见 [使用指南](USAGE.md#litepan-对接)。

`GET /api/settings` 返回媒体来源 `roots`。`POST /api/settings` 可提交 `{"roots":["/movies","/tv"]}`，最多 32 个容器内绝对目录；提交 `{"roots":[]}` 可清空。目录需要已挂载、存在且可读取和遍历。扫描期间修改来源返回 400；目录校验失败时整次设置保持原值。保存来源后不会自动扫描，后续手动扫描或定时扫描使用新来源。环境变量仅用于首次初始化，网页保存的值在重启后优先使用。

旧 STRM 令牌兼容：`POST /api/settings` 可提交 `strm_token_origin`（HTTP(S) origin，不带路径）和 `strm_token`（LitePan `lpk_strm_…` 令牌）。省略令牌字段保留原值，空字符串移除；GET 只返回 origin 和 `strm_token_configured` 布尔值。原始 STRM 不变，签名播放与 Emby 元数据共用替换后的地址。网页原生播放器直接使用 `/api/movies/{id}/play` 的 `url`；不新增视频流接口。
