// Single Source of Truth for all 22 Mainstream Chinese Content Platforms
// Shared across Express backend, Vue 3 studio frontend, and Panlema Assistant MV3 extension.

export type ContentPlatformGroupId = 'media' | 'social' | 'knowledge' | 'tech';
export type ContentPlatformEditorType = 'rich-text' | 'markdown' | 'short-post';

export interface ContentPlatformGroupMeta {
  id: ContentPlatformGroupId;
  name: string;
  shortName: string;
  icon: string;
  description: string;
  order: number;
}

export interface ContentPlatformSelectors {
  title: string[];
  body: string[];
  iframeBody?: string[];
}

export interface ContentPlatformSpec {
  id: string;
  name: string;
  shortName: string;
  group: ContentPlatformGroupId;
  icon: string;
  brandColor: string;
  badgeClass: string;
  editorUrl: string;
  loginUrl: string;
  matchPatterns: string[];
  cookieDomains: string[];
  authCookieNames: string[];
  editorType: ContentPlatformEditorType;
  popular: boolean;
  apiPlatform: 'mp' | 'weibo' | 'baiduTieba';
  tip: string;
  fallbackHint: string;
  selectors: ContentPlatformSelectors;
}

export const CONTENT_PLATFORM_GROUPS: ContentPlatformGroupMeta[] = [
  {
    id: 'media',
    name: '主流图文自媒体',
    shortName: '图文自媒体',
    icon: '📰',
    description: '公众号、知乎、头条号、百家号、搜狐号、网易号、企鹅号',
    order: 1,
  },
  {
    id: 'social',
    name: '社媒种草与动态',
    shortName: '社媒动态',
    icon: '🔥',
    description: '小红书、微博、B站专栏、百度贴吧、大鱼号',
    order: 2,
  },
  {
    id: 'knowledge',
    name: '知识社区与长文',
    shortName: '知识社区',
    icon: '📚',
    description: '简书、豆瓣日记、雪球专栏、一点号',
    order: 3,
  },
  {
    id: 'tech',
    name: '技术博客与开发者社区',
    shortName: '技术博客',
    icon: '💻',
    description: 'CSDN、稀土掘金、博客园、开源中国、思否、51CTO',
    order: 4,
  },
];

export const CONTENT_PLATFORM_GROUP_MAP: Record<ContentPlatformGroupId, ContentPlatformGroupMeta> =
  Object.fromEntries(CONTENT_PLATFORM_GROUPS.map((g) => [g.id, g])) as Record<
    ContentPlatformGroupId,
    ContentPlatformGroupMeta
  >;

export const CONTENT_PLATFORMS: ContentPlatformSpec[] = [
  // ── 1. 主流图文自媒体（7 个） ────────────────────────────────────────────
  {
    id: 'wechat',
    name: '微信公众号',
    shortName: '公众号',
    group: 'media',
    icon: '💚',
    brandColor: '#07C160',
    badgeClass: 'bg-emerald-50 border-emerald-200 text-emerald-800',
    editorUrl: 'https://mp.weixin.qq.com/',
    loginUrl: 'https://mp.weixin.qq.com/',
    matchPatterns: ['https://mp.weixin.qq.com/*'],
    cookieDomains: ['https://mp.weixin.qq.com'],
    authCookieNames: ['slave_sid', 'data_ticket', 'bizuin'],
    editorType: 'rich-text',
    popular: true,
    apiPlatform: 'mp',
    tip: '一键带入图文标题与正文，确认后直接群发 0 风控',
    fallbackHint: '若当前在公众号后台首页，请点左侧「草稿箱 → 新的创作」，按 Ctrl+V / Cmd+V 即可粘贴正文',
    selectors: {
      title: [
        '#title',
        'textarea#title',
        'input[placeholder*="请在这里输入标题"]',
        'input[placeholder*="标题"]',
        'textarea[placeholder*="标题"]',
      ],
      body: ['.ProseMirror', '#edui1_contentplaceholder', '.edui-body-container', '[contenteditable="true"]'],
      iframeBody: ['#ueditor_0', '#edui1_iframeholder iframe', 'iframe[id*="ueditor"]'],
    },
  },
  {
    id: 'zhihu',
    name: '知乎专栏',
    shortName: '知乎',
    group: 'media',
    icon: '💙',
    brandColor: '#0066FF',
    badgeClass: 'bg-blue-50 border-blue-200 text-blue-800',
    editorUrl: 'https://zhuanlan.zhihu.com/write',
    loginUrl: 'https://www.zhihu.com/signin',
    matchPatterns: ['https://zhuanlan.zhihu.com/*', 'https://www.zhihu.com/*'],
    cookieDomains: ['https://www.zhihu.com', 'https://zhuanlan.zhihu.com'],
    authCookieNames: ['z_c0'],
    editorType: 'rich-text',
    popular: true,
    apiPlatform: 'mp',
    tip: '自动带入专栏标题与正文，适合长文干货与资源合集引流',
    fallbackHint: '知乎编辑器就绪后，点击正文区按 Ctrl+V / Cmd+V 即可一键粘贴',
    selectors: {
      title: [
        '.WriteIndex-titleInput textarea',
        'textarea[placeholder*="请输入标题"]',
        'textarea[placeholder*="标题"]',
        'input[placeholder*="标题"]',
      ],
      body: ['.public-DraftEditor-content', '.ProseMirror', '[data-contents="true"]', '[contenteditable="true"]'],
    },
  },
  {
    id: 'toutiao',
    name: '今日头条 / 头条号',
    shortName: '头条号',
    group: 'media',
    icon: '📰',
    brandColor: '#F85959',
    badgeClass: 'bg-red-50 border-red-200 text-red-800',
    editorUrl: 'https://mp.toutiao.com/profile_v4/graphic/publish',
    loginUrl: 'https://mp.toutiao.com/auth/page/login',
    matchPatterns: ['https://mp.toutiao.com/*'],
    cookieDomains: ['https://mp.toutiao.com', 'https://www.toutiao.com'],
    authCookieNames: ['sessionid', 'sessionid_ss', 'sid_tt', 'sso_uid_tt'],
    editorType: 'rich-text',
    popular: true,
    apiPlatform: 'mp',
    tip: '直达头条号图文发文页，高曝光推荐流分发',
    fallbackHint: '头条号创作页加载完毕后，点击正文空白处按 Ctrl+V / Cmd+V 即可粘贴',
    selectors: {
      title: [
        '.publish-editor-title-inner textarea',
        'textarea[placeholder*="请输入文章标题"]',
        'textarea[placeholder*="标题"]',
        'input[placeholder*="标题"]',
      ],
      body: ['.ProseMirror', '.syl-editor-container [contenteditable="true"]', '[contenteditable="true"]'],
    },
  },
  {
    id: 'baijiahao',
    name: '百家号',
    shortName: '百家号',
    group: 'media',
    icon: '🐾',
    brandColor: '#2932E1',
    badgeClass: 'bg-indigo-50 border-indigo-200 text-indigo-800',
    editorUrl: 'https://baijiahao.baidu.com/builder/rc/edit?type=news',
    loginUrl: 'https://baijiahao.baidu.com/builder/theme/bjh/login',
    matchPatterns: ['https://baijiahao.baidu.com/*'],
    cookieDomains: ['https://baijiahao.baidu.com', 'https://www.baidu.com'],
    authCookieNames: ['BDUSS', 'BDUSS_BFESS', 'STOKEN'],
    editorType: 'rich-text',
    popular: true,
    apiPlatform: 'mp',
    tip: '直达百度搜索生态分发，提升长尾关键词自然流量',
    fallbackHint: '百家号正文区加载完成后，点击编辑区按 Ctrl+V / Cmd+V 即可粘贴',
    selectors: {
      title: [
        '.cheetah-input[placeholder*="标题"]',
        'textarea[placeholder*="请输入标题"]',
        'input[placeholder*="请输入标题"]',
        'input[placeholder*="标题"]',
        'textarea[placeholder*="标题"]',
      ],
      body: ['.ProseMirror', '.edui-body-container', '[contenteditable="true"]'],
      iframeBody: ['#ueditor_0', 'iframe[id^="ueditor_"]', '.edui-editor-iframeholder iframe'],
    },
  },
  {
    id: 'sohu',
    name: '搜狐号',
    shortName: '搜狐号',
    group: 'media',
    icon: '🦊',
    brandColor: '#F5A623',
    badgeClass: 'bg-amber-50 border-amber-200 text-amber-800',
    editorUrl: 'https://mp.sohu.com/mpfe/v4/contentManagement/news/addarticle',
    loginUrl: 'https://mp.sohu.com/',
    matchPatterns: ['https://mp.sohu.com/*'],
    cookieDomains: ['https://mp.sohu.com', 'https://www.sohu.com'],
    authCookieNames: ['ppinf', 'pprdig', 'SUV', 'mp_token'],
    editorType: 'rich-text',
    popular: false,
    apiPlatform: 'mp',
    tip: '搜索引擎收录权重高，一键同步图文长尾获客',
    fallbackHint: '搜狐号编辑器加载完毕后，如正文未写入请按 Ctrl+V / Cmd+V 粘贴',
    selectors: {
      title: [
        '.publish-title input',
        'input[placeholder*="请输入标题"]',
        'input[placeholder*="标题"]',
        'textarea[placeholder*="标题"]',
      ],
      body: ['.ql-editor', '.ProseMirror', '.edui-body-container', '[contenteditable="true"]'],
      iframeBody: ['#ueditor_0', 'iframe[id*="ueditor"]'],
    },
  },
  {
    id: 'netease',
    name: '网易号',
    shortName: '网易号',
    group: 'media',
    icon: '🔴',
    brandColor: '#D43C33',
    badgeClass: 'bg-rose-50 border-rose-200 text-rose-800',
    editorUrl: 'https://mp.163.com/subscribe_v4/index.html#/article-publish',
    loginUrl: 'https://mp.163.com/login.html',
    matchPatterns: ['https://mp.163.com/*'],
    cookieDomains: ['https://mp.163.com', 'https://163.com'],
    authCookieNames: ['NTES_SESS', 'P_INFO', 'S_INFO'],
    editorType: 'rich-text',
    popular: false,
    apiPlatform: 'mp',
    tip: '覆盖网易新闻客户端与资讯流，同步发文更省心',
    fallbackHint: '网易号发文页加载后，点击正文框按 Ctrl+V / Cmd+V 即可粘贴',
    selectors: {
      title: [
        '.netease-textarea',
        'textarea[placeholder*="请输入标题"]',
        'input[placeholder*="请输入标题"]',
        'input[placeholder*="标题"]',
        'textarea[placeholder*="标题"]',
      ],
      body: ['.public-DraftEditor-content', '.ProseMirror', '.ql-editor', '[contenteditable="true"]'],
    },
  },
  {
    id: 'penguin',
    name: '企鹅号',
    shortName: '企鹅号',
    group: 'media',
    icon: '🐧',
    brandColor: '#12B7F5',
    badgeClass: 'bg-sky-50 border-sky-200 text-sky-800',
    editorUrl: 'https://om.qq.com/article/articlePublish',
    loginUrl: 'https://om.qq.com/userAuth/index',
    matchPatterns: ['https://om.qq.com/*'],
    cookieDomains: ['https://om.qq.com', 'https://qq.com'],
    authCookieNames: ['omtoken', 'uin', 'skey', 'p_skey'],
    editorType: 'rich-text',
    popular: false,
    apiPlatform: 'mp',
    tip: '覆盖腾讯新闻、QQ 浏览器与微视等多渠道曝光',
    fallbackHint: '企鹅号发文页打开后，如未自动填满请直接按 Ctrl+V / Cmd+V 粘贴',
    selectors: {
      title: [
        '.om-title-input input',
        'textarea[placeholder*="请输入标题"]',
        'input[placeholder*="请输入标题"]',
        'input[placeholder*="标题"]',
      ],
      body: ['.ProseMirror', '.ql-editor', '.edui-body-container', '[contenteditable="true"]'],
      iframeBody: ['#ueditor_0', 'iframe[id*="ueditor"]'],
    },
  },

  // ── 2. 社媒种草与动态（5 个） ────────────────────────────────────────────
  {
    id: 'xiaohongshu',
    name: '小红书创作中心',
    shortName: '小红书',
    group: 'social',
    icon: '📕',
    brandColor: '#FF2442',
    badgeClass: 'bg-pink-50 border-pink-200 text-pink-800',
    editorUrl: 'https://creator.xiaohongshu.com/publish/publish?target=image',
    loginUrl: 'https://creator.xiaohongshu.com/login',
    matchPatterns: ['https://creator.xiaohongshu.com/*', 'https://www.xiaohongshu.com/*'],
    cookieDomains: ['https://creator.xiaohongshu.com', 'https://www.xiaohongshu.com'],
    authCookieNames: ['web_session', 'galaxy_creator_session_id', 'a1'],
    editorType: 'short-post',
    popular: true,
    apiPlatform: 'mp',
    tip: '直达小红书图文发布页，上传配图后标题正文秒级就位',
    fallbackHint: '小红书需先上传至少 1 张图片才会显示标题正文框，传图后点「重新填充」或按 Ctrl+V / Cmd+V',
    selectors: {
      title: ['input[placeholder*="填写标题"]', 'input[placeholder*="标题"]', '.d-text', '.c-input_inner'],
      body: ['#post-textarea', '.tiptap.ProseMirror', '.ql-editor', '.ProseMirror', '[contenteditable="true"]'],
    },
  },
  {
    id: 'weibo',
    name: '微博',
    shortName: '微博',
    group: 'social',
    icon: '🔥',
    brandColor: '#E6162D',
    badgeClass: 'bg-rose-50 border-rose-200 text-rose-800',
    editorUrl: 'https://weibo.com/',
    loginUrl: 'https://weibo.com/newlogin',
    matchPatterns: ['https://weibo.com/*', 'https://www.weibo.com/*'],
    cookieDomains: ['https://weibo.com', 'https://www.weibo.com'],
    authCookieNames: ['SUB', 'SUBP'],
    editorType: 'short-post',
    popular: true,
    apiPlatform: 'weibo',
    tip: '直达微博发布框，自动合并标题与正文，适合超话与热搜引流',
    fallbackHint: '微博已自动合并标题和正文并复制，点击发博框按 Ctrl+V / Cmd+V 即可发布',
    selectors: {
      title: [],
      body: [
        'textarea[placeholder*="新鲜事"]',
        'textarea[placeholder*="想分享"]',
        'textarea[class*="Form_input"]',
        'textarea',
        '[contenteditable="true"]',
      ],
    },
  },
  {
    id: 'bilibili',
    name: 'B站专栏',
    shortName: 'B站专栏',
    group: 'social',
    icon: '📺',
    brandColor: '#FB7299',
    badgeClass: 'bg-sky-50 border-sky-200 text-sky-800',
    editorUrl: 'https://member.bilibili.com/platform/upload/text/edit',
    loginUrl: 'https://passport.bilibili.com/login',
    matchPatterns: ['https://member.bilibili.com/*', 'https://www.bilibili.com/*'],
    cookieDomains: ['https://www.bilibili.com', 'https://member.bilibili.com'],
    authCookieNames: ['SESSDATA', 'DedeUserID'],
    editorType: 'rich-text',
    popular: false,
    apiPlatform: 'mp',
    tip: '覆盖年轻二次元/数码/学习用户群，专栏图文高转化',
    fallbackHint: 'B站专栏编辑器加载后，如正文在独立编辑区请点击后按 Ctrl+V / Cmd+V 粘贴',
    selectors: {
      title: [
        'textarea[placeholder*="请输入标题"]',
        'input[placeholder*="请输入标题"]',
        'input[placeholder*="标题"]',
        'textarea[placeholder*="标题"]',
      ],
      body: ['.ql-editor', '.ProseMirror', '[contenteditable="true"]', 'textarea'],
    },
  },
  {
    id: 'tieba',
    name: '百度贴吧',
    shortName: '百度贴吧',
    group: 'social',
    icon: '🏷️',
    brandColor: '#3385FF',
    badgeClass: 'bg-amber-50 border-amber-200 text-amber-800',
    editorUrl: 'https://tieba.baidu.com/',
    loginUrl: 'https://tieba.baidu.com/',
    matchPatterns: ['https://tieba.baidu.com/*'],
    cookieDomains: ['https://tieba.baidu.com', 'https://www.baidu.com'],
    authCookieNames: ['BDUSS', 'BDUSS_BFESS'],
    editorType: 'rich-text',
    popular: false,
    apiPlatform: 'baiduTieba',
    tip: '精准垂直兴趣吧引流，进入目标贴吧即可快速发帖',
    fallbackHint: '进入目标贴吧并滑到底部发帖框后，点顶部条「重新填充」或按 Ctrl+V / Cmd+V 粘贴',
    selectors: {
      title: [
        'input[name="title"]',
        'input.editor_textfield',
        'input[placeholder*="请填写标题"]',
        'input[placeholder*="标题"]',
      ],
      body: ['#ueditor_replace', '.edui-body-container', '[contenteditable="true"]', 'textarea'],
    },
  },
  {
    id: 'dayu',
    name: '大鱼号',
    shortName: '大鱼号',
    group: 'social',
    icon: '🐋',
    brandColor: '#FF6A00',
    badgeClass: 'bg-orange-50 border-orange-200 text-orange-800',
    editorUrl: 'https://mp.dayu.com/dashboard/article/write',
    loginUrl: 'https://mp.dayu.com/',
    matchPatterns: ['https://mp.dayu.com/*'],
    cookieDomains: ['https://mp.dayu.com'],
    authCookieNames: ['dayu_session', 'uc_session', 'token', 'cna'],
    editorType: 'rich-text',
    popular: false,
    apiPlatform: 'mp',
    tip: '覆盖 UC 浏览器、优酷与夸克资讯流，一文多端分发',
    fallbackHint: '大鱼号创作页加载后，点击正文框按 Ctrl+V / Cmd+V 即可粘贴',
    selectors: {
      title: [
        '.article-write_box-title input',
        'input[placeholder*="请输入标题"]',
        'input[placeholder*="标题"]',
        'textarea[placeholder*="标题"]',
      ],
      body: ['.ProseMirror', '.ql-editor', '.edui-body-container', '[contenteditable="true"]'],
      iframeBody: ['#ueditor_0', 'iframe[id*="ueditor"]'],
    },
  },

  // ── 3. 知识社区与长文（4 个） ────────────────────────────────────────────
  {
    id: 'jianshu',
    name: '简书',
    shortName: '简书',
    group: 'knowledge',
    icon: '✍️',
    brandColor: '#EA6F5A',
    badgeClass: 'bg-rose-50 border-rose-200 text-rose-700',
    editorUrl: 'https://www.jianshu.com/writer',
    loginUrl: 'https://www.jianshu.com/sign_in',
    matchPatterns: ['https://www.jianshu.com/*'],
    cookieDomains: ['https://www.jianshu.com'],
    authCookieNames: ['remember_user_token', '_m7e_session_core'],
    editorType: 'markdown',
    popular: false,
    apiPlatform: 'mp',
    tip: '支持 Markdown 简洁写作，适合经验教程与资源整理笔记',
    fallbackHint: '简书请先在左侧点击「新建文章」，再点顶部「重新填充」或按 Ctrl+V / Cmd+V 粘贴',
    selectors: {
      title: ['input._24i7u', 'input[placeholder*="无标题"]', 'input[placeholder*="标题"]', 'input[type="text"]'],
      body: ['#arthur-editor', 'textarea._3swFR', 'textarea.kalamu-area', '.kalamu-area', 'textarea', '[contenteditable="true"]'],
    },
  },
  {
    id: 'douban',
    name: '豆瓣日记',
    shortName: '豆瓣日记',
    group: 'knowledge',
    icon: '🌿',
    brandColor: '#00B51D',
    badgeClass: 'bg-green-50 border-green-200 text-green-800',
    editorUrl: 'https://www.douban.com/note/create',
    loginUrl: 'https://accounts.douban.com/passport/login',
    matchPatterns: ['https://www.douban.com/*'],
    cookieDomains: ['https://www.douban.com', 'https://douban.com'],
    authCookieNames: ['dbcl2', 'ck'],
    editorType: 'rich-text',
    popular: false,
    apiPlatform: 'mp',
    tip: '影视、读书与学习资源高粘性社区，长尾搜索转化极佳',
    fallbackHint: '豆瓣日记正文已复制到剪贴板，点击编辑区按 Ctrl+V / Cmd+V 即可粘贴',
    selectors: {
      title: [
        '.note-editor-input',
        'textarea[placeholder*="添加标题"]',
        'input[name="note_title"]',
        'textarea[placeholder*="标题"]',
        'input[placeholder*="标题"]',
      ],
      body: ['.public-DraftEditor-content', '.ProseMirror', '[contenteditable="true"]', 'textarea'],
    },
  },
  {
    id: 'xueqiu',
    name: '雪球专栏',
    shortName: '雪球',
    group: 'knowledge',
    icon: '❄️',
    brandColor: '#1369BF',
    badgeClass: 'bg-blue-50 border-blue-200 text-blue-800',
    editorUrl: 'https://xueqiu.com/',
    loginUrl: 'https://xueqiu.com/',
    matchPatterns: ['https://xueqiu.com/*', 'https://*.xueqiu.com/*'],
    cookieDomains: ['https://xueqiu.com'],
    authCookieNames: ['xq_a_token', 'u'],
    editorType: 'short-post',
    popular: false,
    apiPlatform: 'mp',
    tip: '面向财经与投资研报用户群，适合专业资料分享',
    fallbackHint: '在雪球页面点「发帖 / 写专栏」后，点顶部条「重新填充」或按 Ctrl+V / Cmd+V 粘贴',
    selectors: {
      title: ['input[placeholder*="输入标题"]', 'input[placeholder*="标题"]'],
      body: ['.medium-editor-element', '.ProseMirror', '[contenteditable="true"]', 'textarea'],
    },
  },
  {
    id: 'yidian',
    name: '一点资讯 / 一点号',
    shortName: '一点号',
    group: 'knowledge',
    icon: '💡',
    brandColor: '#FF4D4F',
    badgeClass: 'bg-red-50 border-red-200 text-red-700',
    editorUrl: 'https://mp.yidianzixun.com/#/Writing/articleEditor',
    loginUrl: 'https://mp.yidianzixun.com/',
    matchPatterns: ['https://mp.yidianzixun.com/*'],
    cookieDomains: ['https://mp.yidianzixun.com'],
    authCookieNames: ['JSESSIONID', 'mp_token', 'uid'],
    editorType: 'rich-text',
    popular: false,
    apiPlatform: 'mp',
    tip: '兴趣引擎分发渠道，同步铺量增加全网曝光入口',
    fallbackHint: '一点号编辑器加载后，点击正文框按 Ctrl+V / Cmd+V 即可粘贴',
    selectors: {
      title: [
        'input[placeholder*="请输入标题"]',
        'input[placeholder*="标题"]',
        'textarea[placeholder*="标题"]',
      ],
      body: ['.ql-editor', '.ProseMirror', '.edui-body-container', '[contenteditable="true"]'],
      iframeBody: ['#ueditor_0', 'iframe[id*="ueditor"]'],
    },
  },

  // ── 4. 技术博客与开发者社区（6 个） ──────────────────────────────────────
  {
    id: 'csdn',
    name: 'CSDN 博客',
    shortName: 'CSDN',
    group: 'tech',
    icon: '💻',
    brandColor: '#FC5531',
    badgeClass: 'bg-orange-50 border-orange-200 text-orange-800',
    editorUrl: 'https://editor.csdn.net/md/',
    loginUrl: 'https://passport.csdn.net/login',
    matchPatterns: ['https://editor.csdn.net/*', 'https://blog.csdn.net/*', 'https://mp.csdn.net/*'],
    cookieDomains: ['https://editor.csdn.net', 'https://csdn.net'],
    authCookieNames: ['UserToken', 'UserName'],
    editorType: 'markdown',
    popular: true,
    apiPlatform: 'mp',
    tip: '国内最大技术搜索流量池，软件工具与教程资源高转化',
    fallbackHint: 'CSDN Markdown 编辑器就绪后，点击左侧写作区按 Ctrl+V / Cmd+V 即可粘贴',
    selectors: {
      title: ['.article-bar__title', 'input[placeholder*="请输入文章标题"]', 'input[placeholder*="标题"]'],
      body: ['.editor__inner[contenteditable="true"]', '.CodeMirror', '.CodeMirror textarea', 'textarea', '[contenteditable="true"]'],
    },
  },
  {
    id: 'juejin',
    name: '稀土掘金',
    shortName: '掘金',
    group: 'tech',
    icon: '💎',
    brandColor: '#1E80FF',
    badgeClass: 'bg-blue-50 border-blue-200 text-blue-700',
    editorUrl: 'https://juejin.cn/editor/drafts/new',
    loginUrl: 'https://juejin.cn/login',
    matchPatterns: ['https://juejin.cn/*'],
    cookieDomains: ['https://juejin.cn'],
    authCookieNames: ['sessionid', 'sessionid_ss'],
    editorType: 'markdown',
    popular: true,
    apiPlatform: 'mp',
    tip: '高活跃开发者社区，AI 工具、效率软件与技术合集首选',
    fallbackHint: '掘金使用 Markdown 编辑器，若未自动写入请点击左侧编辑区按 Ctrl+V / Cmd+V',
    selectors: {
      title: ['input.title-input', 'input[placeholder*="输入文章标题"]', 'input[placeholder*="标题"]'],
      body: ['.bytemd-editor .CodeMirror', '.CodeMirror', '.CodeMirror textarea', 'textarea', '[contenteditable="true"]'],
    },
  },
  {
    id: 'cnblogs',
    name: '博客园',
    shortName: '博客园',
    group: 'tech',
    icon: '🌳',
    brandColor: '#2E7ACC',
    badgeClass: 'bg-sky-50 border-sky-200 text-sky-800',
    editorUrl: 'https://i.cnblogs.com/posts/edit',
    loginUrl: 'https://account.cnblogs.com/signin',
    matchPatterns: ['https://i.cnblogs.com/*'],
    cookieDomains: ['https://i.cnblogs.com', 'https://www.cnblogs.com'],
    authCookieNames: ['.Cnblogs.AspNetCore.Cookies', '.CNBlogsCookie'],
    editorType: 'markdown',
    popular: false,
    apiPlatform: 'mp',
    tip: '老牌技术博客权重稳定，兼容 Markdown 与富文本编辑器',
    fallbackHint: '博客园编辑页加载完毕后，点击正文区按 Ctrl+V / Cmd+V 即可粘贴',
    selectors: {
      title: ['#post-title', 'input[placeholder*="标题"]', 'input[name="title"]'],
      body: ['#md-editor', '.CodeMirror', 'textarea.markdown-editor', 'textarea', '[contenteditable="true"]'],
      iframeBody: ['#Editor_Edit_EditorBody_ifr', 'iframe.tox-edit-area__iframe', 'iframe[id*="mce"]'],
    },
  },
  {
    id: 'oschina',
    name: '开源中国',
    shortName: '开源中国',
    group: 'tech',
    icon: '🐙',
    brandColor: '#21B351',
    badgeClass: 'bg-emerald-50 border-emerald-200 text-emerald-800',
    editorUrl: 'https://my.oschina.net/blog/write',
    loginUrl: 'https://www.oschina.net/home/login',
    matchPatterns: ['https://my.oschina.net/*', 'https://www.oschina.net/*'],
    cookieDomains: ['https://my.oschina.net', 'https://www.oschina.net'],
    authCookieNames: ['oscid', '_user_behavior_'],
    editorType: 'markdown',
    popular: false,
    apiPlatform: 'mp',
    tip: '开源软件与技术项目核心阵地，精准触达程序员群体',
    fallbackHint: '开源中国博客写作页打开后，如正文未写入请按 Ctrl+V / Cmd+V 粘贴',
    selectors: {
      title: ['input[name="title"]', 'input[placeholder*="请输入文章标题"]', 'input[placeholder*="标题"]'],
      body: ['.CodeMirror', '.ck-editor__editable', 'textarea[name="content"]', '[contenteditable="true"]', 'textarea'],
      iframeBody: ['iframe.cke_wysiwyg_frame', 'iframe[title*="富文本"]'],
    },
  },
  {
    id: 'segmentfault',
    name: '思否 SegmentFault',
    shortName: '思否',
    group: 'tech',
    icon: '🟩',
    brandColor: '#009A61',
    badgeClass: 'bg-teal-50 border-teal-200 text-teal-800',
    editorUrl: 'https://segmentfault.com/write',
    loginUrl: 'https://segmentfault.com/user/login',
    matchPatterns: ['https://segmentfault.com/*'],
    cookieDomains: ['https://segmentfault.com'],
    authCookieNames: ['PHPSESSID', 'sf_remember'],
    editorType: 'markdown',
    popular: false,
    apiPlatform: 'mp',
    tip: '高质量技术问答与专栏社区，Markdown 原生同步体验佳',
    fallbackHint: '思否写作页就绪后，点击左侧 Markdown 编辑区按 Ctrl+V / Cmd+V 即可粘贴',
    selectors: {
      title: ['input[name="title"]', 'input[placeholder*="请输入标题"]', 'input[placeholder*="标题"]'],
      body: ['.CodeMirror', '.codemirror-editor', 'textarea[name="text"]', 'textarea', '[contenteditable="true"]'],
    },
  },
  {
    id: 'cto51',
    name: '51CTO 博客',
    shortName: '51CTO',
    group: 'tech',
    icon: '🛠️',
    brandColor: '#E63946',
    badgeClass: 'bg-red-50 border-red-200 text-red-800',
    editorUrl: 'https://blog.51cto.com/blogger/publish',
    loginUrl: 'https://home.51cto.com/index',
    matchPatterns: ['https://blog.51cto.com/*'],
    cookieDomains: ['https://blog.51cto.com', 'https://home.51cto.com'],
    authCookieNames: ['www51cto', 'identity', 'uid'],
    editorType: 'markdown',
    popular: false,
    apiPlatform: 'mp',
    tip: 'IT 运维、架构与考证学习群体集中，技术资料转化稳定',
    fallbackHint: '51CTO 博客编辑页加载后，如正文未写入请点击编辑框按 Ctrl+V / Cmd+V',
    selectors: {
      title: ['#title', 'input[name="title"]', 'input[placeholder*="请输入标题"]', 'input[placeholder*="标题"]'],
      body: ['.CodeMirror', '.editormd-markdown-textarea', '.ck-editor__editable', 'textarea', '[contenteditable="true"]'],
    },
  },
];

export const CONTENT_PLATFORM_MAP: Record<string, ContentPlatformSpec> = Object.fromEntries(
  CONTENT_PLATFORMS.map((p) => [p.id, p])
);

export const POPULAR_CONTENT_PLATFORM_IDS: string[] = CONTENT_PLATFORMS.filter((p) => p.popular).map(
  (p) => p.id
);

export const EDITOR_TYPE_LABELS: Record<ContentPlatformEditorType, string> = {
  'rich-text': '富文本',
  markdown: 'Markdown',
  'short-post': '图文动态',
};

export interface ExtensionPlatformSummary {
  id: string;
  name: string;
  shortName: string;
  group: ContentPlatformGroupId;
  groupName: string;
  icon: string;
  brandColor: string;
  editorUrl: string;
  editorType: ContentPlatformEditorType;
  popular: boolean;
}

export function getExtensionSupportedPlatforms(): ExtensionPlatformSummary[] {
  return CONTENT_PLATFORMS.map((p) => ({
    id: p.id,
    name: p.name,
    shortName: p.shortName,
    group: p.group,
    groupName: CONTENT_PLATFORM_GROUP_MAP[p.group].name,
    icon: p.icon,
    brandColor: p.brandColor,
    editorUrl: p.editorUrl,
    editorType: p.editorType,
    popular: p.popular,
  }));
}

export function getAllPlatformMatchPatterns(): string[] {
  return Array.from(new Set(CONTENT_PLATFORMS.flatMap((p) => p.matchPatterns)));
}

export function getExtensionHostPermissions(): string[] {
  return Array.from(
    new Set([
      'https://pan.quark.cn/*',
      'https://drive-pc.quark.cn/*',
      'https://*.quark.cn/*',
      'https://pan.baidu.com/*',
      'https://*.baidu.com/*',
      ...getAllPlatformMatchPatterns(),
      'http://127.0.0.1/*',
      'http://localhost/*',
      'http://*/*',
      'https://*/*',
    ])
  );
}
