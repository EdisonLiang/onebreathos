export type DictCategory =
  | '均衡'
  | 'CO₂ / O₂'
  | 'LMC / BO'
  | '救援'
  | '技术'
  | '装备'
  /** DiveBuddy MCP docs that don't map to a freediving cue category */
  | '知识库'

export type DictEntry = {
  id: string
  title: string
  en: string
  /** Wiki menu id/title or classic FO cue category */
  category: DictCategory | string
  tags: string[]
  scene: string
  symptom?: string
  body: string
}

export type JinnangTip = {
  id: string
  title: string
  body: string
  tone: '技术' | '安全' | '心态'
}

export const DICT_CATEGORIES: DictCategory[] = [
  '均衡',
  'CO₂ / O₂',
  'LMC / BO',
  '救援',
  '技术',
  '装备',
]

export const DICT_ENTRIES: DictEntry[] = [
  {
    id: 'd1',
    title: 'Frenzel 均衡',
    en: 'FRENZEL',
    category: '均衡',
    tags: ['耳压', '下潜', '深度'],
    scene: '下潜途中',
    symptom: '耳闷 / 刺痛',
    body: '舌根上提、软腭关闭，用舌作活塞把空气压入咽鼓管。动作小、频次够；不要等痛了再补。',
  },
  {
    id: 'd2',
    title: 'Valsalva',
    en: 'VALSALVA',
    category: '均衡',
    tags: ['入门', '浅水'],
    scene: '水面准备 / 浅段',
    symptom: '压不平',
    body: '捏鼻轻吹。深度增加后效率下降，宜过渡到 Frenzel。切忌用力过猛伤中耳。',
  },
  {
    id: 'd3',
    title: 'CO₂ 耐受',
    en: 'CO₂ TOLERANCE',
    category: 'CO₂ / O₂',
    tags: ['静态', 'table'],
    scene: '干练 / 泳池静态',
    body: '短休息递进 table 练的是放松面对冲动，不是硬扛。冲动来时放长呼气感、放松肩颈。',
  },
  {
    id: 'd4',
    title: 'O₂ 缺氧感',
    en: 'HYPOXIA CUES',
    category: 'CO₂ / O₂',
    tags: ['视野', '判断'],
    scene: '长屏气尾段',
    symptom: '视野收窄 / 迟钝',
    body: '注意隧道视野、反应变慢、口周发麻。训练中一有异常立刻终止上浮，由伙伴监护。',
  },
  {
    id: 'd5',
    title: 'LMC 征兆',
    en: 'LOSS OF MOTOR CONTROL',
    category: 'LMC / BO',
    tags: ['安全', '水面'],
    scene: '出水后 15 秒内',
    symptom: '头部不稳 / 失焦',
    body: '出水后无法稳定支撑头部、眼神涣散、失控颤抖即为 LMC。立即气通、保持气道，伙伴托头复原。',
  },
  {
    id: 'd6',
    title: '黑视 BO',
    en: 'BLACKOUT',
    category: 'LMC / BO',
    tags: ['急救', '伙伴'],
    scene: '水面或水下',
    body: '意识丧失。伙伴优先保证气道与呼吸，按课程救援流程执行；禁止独自深潜。',
  },
  {
    id: 'd7',
    title: '水面救援位',
    en: 'SURFACE SUPPORT',
    category: '救援',
    tags: ['伙伴', '流程'],
    scene: '出水监护',
    body: '从后方/侧方托下颌与后脑，确保口鼻出水；吹气前确认气道通畅。自己先稳住浮力。',
  },
  {
    id: 'd8',
    title: '水下接近',
    en: 'UW APPROACH',
    category: '救援',
    tags: ['深度', '安全'],
    scene: '伙伴无响应',
    body: '垂直接近、控制配重、抓住再上浮。上浮中持续关注气道，出水后转入水面救援。',
  },
  {
    id: 'd9',
    title: '蛙鞋节奏',
    en: 'FINNING',
    category: '技术',
    tags: ['DYN', '效率'],
    scene: '水平游进',
    body: '髋发力、膝踝松；滑行段留够，不要用频率硬堆距离。肩沉、颈长。',
  },
  {
    id: 'd10',
    title: '池底转身',
    en: 'TURN',
    category: '技术',
    tags: ['DYN', '技巧日'],
    scene: '泳池折返',
    body: '提前收腿、一点触壁、推开后先滑再踢。转身不求速度，求方向与放松。',
  },
  {
    id: 'd11',
    title: '中性浮力',
    en: 'NEUTRAL BUOYANCY',
    category: '装备',
    tags: ['配重', '深度'],
    scene: '课前微调',
    body: '呼气后约在目标中性深度悬浮。过重消耗均衡与安全余量；过轻下不去又耗氧。',
  },
  {
    id: 'd12',
    title: '面镜进水',
    en: 'MASK',
    category: '装备',
    tags: ['均衡', '舒适'],
    scene: '下潜刺激',
    symptom: '面罩压痛',
    body: '用鼻轻呼气平衡面镜容积。选低容积面镜，头发勿卡在裙边。',
  },
]

export const JINNANG_TIPS: JinnangTip[] = [
  {
    id: 'j1',
    title: '肩先沉',
    body: '水面最后一次吸气前，先让肩落下去。许多「紧」其实从肩开始。',
    tone: '技术',
  },
  {
    id: 'j2',
    title: '痛就停',
    body: '耳压刺痛不是勋章。上浮一点，再均衡。硬压是最贵的捷径。',
    tone: '安全',
  },
  {
    id: 'j3',
    title: '冲动不是失败',
    body: 'CO₂ 冲动来了，先打招呼再决定要不要结束。和冲动共处，比压过它更像训练。',
    tone: '心态',
  },
  {
    id: 'j4',
    title: '伙伴在场',
    body: '再短的静态、再浅的池，也要有人看着你出水后的十五秒。',
    tone: '安全',
  },
  {
    id: 'j5',
    title: '今天只练一个点',
    body: '技巧日选一个：均衡、转身或滑行。贪多会让神经重新绷紧。',
    tone: '技术',
  },
  {
    id: 'j6',
    title: '记一条就够',
    body: '课后往感觉池丢一句真话，比写长日志更可能「用上」。',
    tone: '心态',
  },
  {
    id: 'j7',
    title: '重课后天要轻',
    body: '白板上看见「重」，旁边就该有「恢复」。节奏是训练的一部分。',
    tone: '技术',
  },
  {
    id: 'j8',
    title: '冷水先热身长一点',
    body: '水温低时多给血管和关节时间。仓促下水，均衡与判断都会变钝。',
    tone: '安全',
  },
  {
    id: 'j9',
    title: '慢出水面',
    body: '最后几米别赶。慢慢抬头，呼吸先浅后深，给黑视一点逃跑的时间。',
    tone: '安全',
  },
  {
    id: 'j10',
    title: '镜像呼吸',
    body: '紧张时跟伙伴对呼吸：同节奏吸、同节奏呼。节奏比鼓励的话更管用。',
    tone: '心态',
  },
  {
    id: 'j11',
    title: '均衡提前半拍',
    body: '等耳疼再压已经晚了。下降节奏里把均衡插在「还舒服」的那一拍。',
    tone: '技术',
  },
  {
    id: 'j12',
    title: '一课一复盘句',
    body: '复盘只写一句「下次改什么」。句子短，下周白板才看得见。',
    tone: '心态',
  },
]

export function filterEntries(
  entries: DictEntry[],
  query: string,
  category: DictCategory | string | '全部',
): DictEntry[] {
  const q = query.trim().toLowerCase()
  return entries.filter((e) => {
    if (category !== '全部') {
      const hit =
        e.category === category ||
        e.scene === category ||
        e.category.startsWith(`${category}::`) ||
        e.tags.includes(category)
      if (!hit) return false
    }
    if (!q) return true
    const hay = [e.title, e.en, e.category, e.scene, e.symptom ?? '', e.body, ...e.tags]
      .join(' ')
      .toLowerCase()
    return hay.includes(q)
  })
}

export function drawJinnang(excludeId?: string): JinnangTip {
  const pool = excludeId
    ? JINNANG_TIPS.filter((t) => t.id !== excludeId)
    : JINNANG_TIPS
  return pool[Math.floor(Math.random() * pool.length)]!
}
