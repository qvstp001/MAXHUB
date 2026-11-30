# 头像与字幕来源

头像索引协议参考 [Gfriends](https://github.com/gfriends/gfriends) 的 Filetree.json 文档，按姓名及别名匹配，多个目录匹配时采用后列出的较高质量来源。仅按需读取 Content 下的单张图片，不打包或镜像整个头像库；图片来源与权利归原提供者。

补充AVBase、Minnano的公开人物头像读取、中文/日文字形转换和确认匹配。调研项目、实现边界与OpenCC字典归属见[演员来源说明](ACTOR_SOURCES.md)。用户明确扩展演员头像来源，不恢复整套电影刮削或订阅。

字幕检索协议参考 [PotplayerJavChineseSubs_subtitlecat](https://github.com/736368217/PotplayerJavChineseSubs_subtitlecat)（MIT，Copyright (c) 2024 Exhen & Contributors）和 [mpv-javsubs](https://github.com/Bolov01/mpv-javsubs) 的流程。MAXHUB 使用标准库独立实现 HTML／JSON 解析、受限下载与网页控件，不安装播放器插件或其依赖。迅雷使用 api-shoulei-ssl.xunlei.com/oracle/subtitle 的片名检索；SubtitleCat 使用搜索页与实际存在的语言下载链接。

字幕 SRT/ASS/SSA/VTT 转换保留并适配自本仓库归档 Peach 实现，随本项目 AGPL-3.0-or-later 许可。ASS 只保留文本时间轴。网络接口和站点结构可能变化；失败提供重试与来源切换，已缓存资料独立可用。
