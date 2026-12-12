/**
 * DiveBuddy 知识库 —— 插件唯一会主动连的服务。
 *
 * 端点里的 uuid 是**知识库 id**，不是用户 id：所有用户连的是同一个知识库，
 * 各自的权限由激活码（DiveBuddy token）区分。所以它是一个常量，
 * 不需要用户在界面上填 —— 授权页只留「激活码」一栏。
 *
 * 这里写死一个地址是有意的取舍：
 * - 好处：用户只填激活码就能激活，不需要知道任何 URL；
 * - 代价：插件会固定与本服务通信，这一点在 README 的「网络请求」与
 *   社区目录的披露章节里如实写明（Obsidian 政策要求列出全部外联域名）。
 *
 * 换成别的知识库（比如用户自建）时，改这一处即可；
 * `data.json` 里已记录的端点优先于它（老用户的既有配置不受影响）。
 */
export const DIVEBUDDY_MCP_ENDPOINT =
  'https://kb.divebuddy.fun/mcp/f110ab66-6d9f-40e7-a016-d178cf248577'

/** 上面的地址在预检里要能对上 —— 「只放行这一个地址」的闸靠它。 */
export const DIVEBUDDY_MCP_HOST = 'kb.divebuddy.fun'
