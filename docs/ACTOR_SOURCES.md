# 演员姓名与头像来源

这里只补全演员头像和保存用户确认的匹配，不导入整套影片资料、作品列表或人物简介。来源目录/NFO始终只读；联网需明确点击获取、搜索或启动批量任务。

## 参考项目与采用方式

| 项目 | 借鉴与边界 |
| --- | --- |
| [Gfriends](https://github.com/gfriends/gfriends) | 依照Filetree.json的姓名键与同一图片文件识别公开艺名；质量目录后列者优先。不打包或镜像头像库。 |
| [JavFlow](https://github.com/Dyeink02/javflow/tree/28ab9a67c7057a36faeeed76a9a6321753a28d1c/wails-shell/internal/actresslookup)（MIT） | 参考确认过的别名复用、同名候选确认、限定人物区域而非推荐区的思路。MAXHUB独立用标准库实现，不复制其演员别名全集、浏览器恢复或验证码逻辑。 |
| [MetaTube SDK](https://github.com/metatube-community/metatube-sdk-go/tree/2dfa1c2c008c3f02fcd19c102fcdc95daf354164/provider)（Apache-2.0） | 调研多提供商结构及Gfriends/AVBase来源。仅保留三个小型头像适配器，不引入SDK、全套电影刮削或第三方上游修改。 |
| [OpenCC](https://github.com/BYVoid/OpenCC/tree/1a06fa49541db0e24bebd6a314e4500957b28ad2)（Apache-2.0） | 简繁转换使用纯Python实现；官方`data/dictionary/JPShinjitaiCharacters.txt`用于日本新旧字形。该字典原样保存在`maxhub/name_data`，附LICENSE/AUTHORS。没有使用生成的演员身份映射表。 |

还调研了Jav Actors Mapping等中文名全集，但未确认可复用许可，未打包、下载到发行文件或依赖它们作为运行数据。中文译名与日文假名不一定能按字形转换，优先依靠Gfriends/站点别名以及用户确认的匹配。

## 三个来源

1. **Gfriends**：三天索引缓存，简繁/日文字形归一化后匹配姓名键。一个归一化姓名指向多个人物时要求选择；近似字符串只在搜索时提供候选。根据同一文件名关联的公开别名，可以把中文艺名转换为另一个来源使用的日文姓名。
2. **[AVBase](https://www.avbase.net/)**：通过`/talents/{姓名}`读取公开`__NEXT_DATA__`里的`pageProps.talent.primary/actors`，只保存姓名、站点关联艺名及演员图片地址。头像只接受DMM的`/mono/actjpgs/`，不误用作品封面。2026-11-29公开示例中文名探针验证成功；头像是站点提供的125×125原图，未承诺高清。
3. **[Minnano AV](https://www.minnano-av.com/)**：姓名搜索、限定`tbllist actress`表格、人物页canonical/标题/JSON-LD Person和`act-profile`别名。忽略侧栏/推荐人物，人物资料姓名必须与标题一致。2026-11-29公网探针被访问限制拒绝，适配器保留为补充，不能保证当前可用；不绕过验证。

自动获取依次尝试Gfriends、AVBase、Minnano，只应用唯一的姓名/来源别名匹配。已经保存的来源身份优先复用；来源失败会提示重新搜索或清除规则，不默默改成人物猜测。保存规则不会给本地演员自动增加别名或执行合并。

## 请求、缓存与确认

只访问固定HTTPS主机和路径，逐跳验证重定向；页面最多2MiB、图片8MiB，再由Pillow校验/缩小为WebP。每来源页面串行间隔一秒，失败退避五分钟，404可继续尝试下一字形。只持久化一天的小型人物记录，不保存完整HTML或作品列表。

候选是内存中的随机标识，有效30分钟且最多200项，与本地演员绑定。浏览器只获得同源预览和候选标识，不能指定远程图片URL。用户选用后头像与持久匹配同事务保存；匹配规则可单独清除。自定义头像不被批量覆盖，批量提交也不会覆盖任务期间的手动头像/规则修改。

头像版权与站点内容权利归原提供者，MAXHUB不随软件分发真实头像。第三方站点可能调整接口；自动回归使用虚构姓名/响应，公开探针与NAS实际馆藏测试分别记录。
