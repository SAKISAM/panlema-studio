// Auto-generated from shared/syncPlatforms.ts — Single Source of Truth (22 platforms)
// Do not edit manually; run `npm run build:extension` to regenerate.
(function (root) {
  root.PANLEMA_SYNC_DATA = {
  "groups": [
    {
      "id": "media",
      "name": "主流图文自媒体",
      "shortName": "图文自媒体",
      "icon": "📰",
      "description": "公众号、知乎、头条号、百家号、搜狐号、网易号、企鹅号",
      "order": 1
    },
    {
      "id": "social",
      "name": "社媒种草与动态",
      "shortName": "社媒动态",
      "icon": "🔥",
      "description": "小红书、微博、B站专栏、百度贴吧、大鱼号",
      "order": 2
    },
    {
      "id": "knowledge",
      "name": "知识社区与长文",
      "shortName": "知识社区",
      "icon": "📚",
      "description": "简书、豆瓣日记、雪球专栏、一点号",
      "order": 3
    },
    {
      "id": "tech",
      "name": "技术博客与开发者社区",
      "shortName": "技术博客",
      "icon": "💻",
      "description": "CSDN、稀土掘金、博客园、开源中国、思否、51CTO",
      "order": 4
    }
  ],
  "platforms": [
    {
      "id": "wechat",
      "name": "微信公众号",
      "shortName": "公众号",
      "group": "media",
      "icon": "💚",
      "brandColor": "#07C160",
      "editorUrl": "https://mp.weixin.qq.com/",
      "loginUrl": "https://mp.weixin.qq.com/",
      "matchPatterns": [
        "https://mp.weixin.qq.com/*"
      ],
      "cookieDomains": [
        "https://mp.weixin.qq.com"
      ],
      "authCookieNames": [
        "slave_sid",
        "data_ticket",
        "bizuin"
      ],
      "editorType": "rich-text",
      "popular": true,
      "fallbackHint": "若当前在公众号后台首页，请点左侧「草稿箱 → 新的创作」，按 Ctrl+V / Cmd+V 即可粘贴正文",
      "selectors": {
        "title": [
          "#title",
          "textarea#title",
          "input[placeholder*=\"请在这里输入标题\"]",
          "input[placeholder*=\"标题\"]",
          "textarea[placeholder*=\"标题\"]"
        ],
        "body": [
          ".ProseMirror",
          "#edui1_contentplaceholder",
          ".edui-body-container",
          "[contenteditable=\"true\"]"
        ],
        "iframeBody": [
          "#ueditor_0",
          "#edui1_iframeholder iframe",
          "iframe[id*=\"ueditor\"]"
        ]
      }
    },
    {
      "id": "zhihu",
      "name": "知乎专栏",
      "shortName": "知乎",
      "group": "media",
      "icon": "💙",
      "brandColor": "#0066FF",
      "editorUrl": "https://zhuanlan.zhihu.com/write",
      "loginUrl": "https://www.zhihu.com/signin",
      "matchPatterns": [
        "https://zhuanlan.zhihu.com/*",
        "https://www.zhihu.com/*"
      ],
      "cookieDomains": [
        "https://www.zhihu.com",
        "https://zhuanlan.zhihu.com"
      ],
      "authCookieNames": [
        "z_c0"
      ],
      "editorType": "rich-text",
      "popular": true,
      "fallbackHint": "知乎编辑器就绪后，点击正文区按 Ctrl+V / Cmd+V 即可一键粘贴",
      "selectors": {
        "title": [
          ".WriteIndex-titleInput textarea",
          "textarea[placeholder*=\"请输入标题\"]",
          "textarea[placeholder*=\"标题\"]",
          "input[placeholder*=\"标题\"]"
        ],
        "body": [
          ".public-DraftEditor-content",
          ".ProseMirror",
          "[data-contents=\"true\"]",
          "[contenteditable=\"true\"]"
        ]
      }
    },
    {
      "id": "toutiao",
      "name": "今日头条 / 头条号",
      "shortName": "头条号",
      "group": "media",
      "icon": "📰",
      "brandColor": "#F85959",
      "editorUrl": "https://mp.toutiao.com/profile_v4/graphic/publish",
      "loginUrl": "https://mp.toutiao.com/auth/page/login",
      "matchPatterns": [
        "https://mp.toutiao.com/*"
      ],
      "cookieDomains": [
        "https://mp.toutiao.com",
        "https://www.toutiao.com"
      ],
      "authCookieNames": [
        "sessionid",
        "sessionid_ss",
        "sid_tt",
        "sso_uid_tt"
      ],
      "editorType": "rich-text",
      "popular": true,
      "fallbackHint": "头条号创作页加载完毕后，点击正文空白处按 Ctrl+V / Cmd+V 即可粘贴",
      "selectors": {
        "title": [
          ".publish-editor-title-inner textarea",
          "textarea[placeholder*=\"请输入文章标题\"]",
          "textarea[placeholder*=\"标题\"]",
          "input[placeholder*=\"标题\"]"
        ],
        "body": [
          ".ProseMirror",
          ".syl-editor-container [contenteditable=\"true\"]",
          "[contenteditable=\"true\"]"
        ]
      }
    },
    {
      "id": "baijiahao",
      "name": "百家号",
      "shortName": "百家号",
      "group": "media",
      "icon": "🐾",
      "brandColor": "#2932E1",
      "editorUrl": "https://baijiahao.baidu.com/builder/rc/edit?type=news",
      "loginUrl": "https://baijiahao.baidu.com/builder/theme/bjh/login",
      "matchPatterns": [
        "https://baijiahao.baidu.com/*"
      ],
      "cookieDomains": [
        "https://baijiahao.baidu.com",
        "https://www.baidu.com"
      ],
      "authCookieNames": [
        "BDUSS",
        "BDUSS_BFESS",
        "STOKEN"
      ],
      "editorType": "rich-text",
      "popular": true,
      "fallbackHint": "百家号正文区加载完成后，点击编辑区按 Ctrl+V / Cmd+V 即可粘贴",
      "selectors": {
        "title": [
          ".cheetah-input[placeholder*=\"标题\"]",
          "textarea[placeholder*=\"请输入标题\"]",
          "input[placeholder*=\"请输入标题\"]",
          "input[placeholder*=\"标题\"]",
          "textarea[placeholder*=\"标题\"]"
        ],
        "body": [
          ".ProseMirror",
          ".edui-body-container",
          "[contenteditable=\"true\"]"
        ],
        "iframeBody": [
          "#ueditor_0",
          "iframe[id^=\"ueditor_\"]",
          ".edui-editor-iframeholder iframe"
        ]
      }
    },
    {
      "id": "sohu",
      "name": "搜狐号",
      "shortName": "搜狐号",
      "group": "media",
      "icon": "🦊",
      "brandColor": "#F5A623",
      "editorUrl": "https://mp.sohu.com/mpfe/v4/contentManagement/news/addarticle",
      "loginUrl": "https://mp.sohu.com/",
      "matchPatterns": [
        "https://mp.sohu.com/*"
      ],
      "cookieDomains": [
        "https://mp.sohu.com",
        "https://www.sohu.com"
      ],
      "authCookieNames": [
        "ppinf",
        "pprdig",
        "SUV",
        "mp_token"
      ],
      "editorType": "rich-text",
      "popular": false,
      "fallbackHint": "搜狐号编辑器加载完毕后，如正文未写入请按 Ctrl+V / Cmd+V 粘贴",
      "selectors": {
        "title": [
          ".publish-title input",
          "input[placeholder*=\"请输入标题\"]",
          "input[placeholder*=\"标题\"]",
          "textarea[placeholder*=\"标题\"]"
        ],
        "body": [
          ".ql-editor",
          ".ProseMirror",
          ".edui-body-container",
          "[contenteditable=\"true\"]"
        ],
        "iframeBody": [
          "#ueditor_0",
          "iframe[id*=\"ueditor\"]"
        ]
      }
    },
    {
      "id": "netease",
      "name": "网易号",
      "shortName": "网易号",
      "group": "media",
      "icon": "🔴",
      "brandColor": "#D43C33",
      "editorUrl": "https://mp.163.com/subscribe_v4/index.html#/article-publish",
      "loginUrl": "https://mp.163.com/login.html",
      "matchPatterns": [
        "https://mp.163.com/*"
      ],
      "cookieDomains": [
        "https://mp.163.com",
        "https://163.com"
      ],
      "authCookieNames": [
        "NTES_SESS",
        "P_INFO",
        "S_INFO"
      ],
      "editorType": "rich-text",
      "popular": false,
      "fallbackHint": "网易号发文页加载后，点击正文框按 Ctrl+V / Cmd+V 即可粘贴",
      "selectors": {
        "title": [
          ".netease-textarea",
          "textarea[placeholder*=\"请输入标题\"]",
          "input[placeholder*=\"请输入标题\"]",
          "input[placeholder*=\"标题\"]",
          "textarea[placeholder*=\"标题\"]"
        ],
        "body": [
          ".public-DraftEditor-content",
          ".ProseMirror",
          ".ql-editor",
          "[contenteditable=\"true\"]"
        ]
      }
    },
    {
      "id": "penguin",
      "name": "企鹅号",
      "shortName": "企鹅号",
      "group": "media",
      "icon": "🐧",
      "brandColor": "#12B7F5",
      "editorUrl": "https://om.qq.com/article/articlePublish",
      "loginUrl": "https://om.qq.com/userAuth/index",
      "matchPatterns": [
        "https://om.qq.com/*"
      ],
      "cookieDomains": [
        "https://om.qq.com",
        "https://qq.com"
      ],
      "authCookieNames": [
        "omtoken",
        "uin",
        "skey",
        "p_skey"
      ],
      "editorType": "rich-text",
      "popular": false,
      "fallbackHint": "企鹅号发文页打开后，如未自动填满请直接按 Ctrl+V / Cmd+V 粘贴",
      "selectors": {
        "title": [
          ".om-title-input input",
          "textarea[placeholder*=\"请输入标题\"]",
          "input[placeholder*=\"请输入标题\"]",
          "input[placeholder*=\"标题\"]"
        ],
        "body": [
          ".ProseMirror",
          ".ql-editor",
          ".edui-body-container",
          "[contenteditable=\"true\"]"
        ],
        "iframeBody": [
          "#ueditor_0",
          "iframe[id*=\"ueditor\"]"
        ]
      }
    },
    {
      "id": "xiaohongshu",
      "name": "小红书创作中心",
      "shortName": "小红书",
      "group": "social",
      "icon": "📕",
      "brandColor": "#FF2442",
      "editorUrl": "https://creator.xiaohongshu.com/publish/publish?target=image",
      "loginUrl": "https://creator.xiaohongshu.com/login",
      "matchPatterns": [
        "https://creator.xiaohongshu.com/*",
        "https://www.xiaohongshu.com/*"
      ],
      "cookieDomains": [
        "https://creator.xiaohongshu.com",
        "https://www.xiaohongshu.com"
      ],
      "authCookieNames": [
        "web_session",
        "galaxy_creator_session_id",
        "a1"
      ],
      "editorType": "short-post",
      "popular": true,
      "fallbackHint": "小红书需先上传至少 1 张图片才会显示标题正文框，传图后点「重新填充」或按 Ctrl+V / Cmd+V",
      "selectors": {
        "title": [
          "input[placeholder*=\"填写标题\"]",
          "input[placeholder*=\"标题\"]",
          ".d-text",
          ".c-input_inner"
        ],
        "body": [
          "#post-textarea",
          ".tiptap.ProseMirror",
          ".ql-editor",
          ".ProseMirror",
          "[contenteditable=\"true\"]"
        ]
      }
    },
    {
      "id": "weibo",
      "name": "微博",
      "shortName": "微博",
      "group": "social",
      "icon": "🔥",
      "brandColor": "#E6162D",
      "editorUrl": "https://weibo.com/",
      "loginUrl": "https://weibo.com/newlogin",
      "matchPatterns": [
        "https://weibo.com/*",
        "https://www.weibo.com/*"
      ],
      "cookieDomains": [
        "https://weibo.com",
        "https://www.weibo.com"
      ],
      "authCookieNames": [
        "SUB",
        "SUBP"
      ],
      "editorType": "short-post",
      "popular": true,
      "fallbackHint": "微博已自动合并标题和正文并复制，点击发博框按 Ctrl+V / Cmd+V 即可发布",
      "selectors": {
        "title": [],
        "body": [
          "textarea[placeholder*=\"新鲜事\"]",
          "textarea[placeholder*=\"想分享\"]",
          "textarea[class*=\"Form_input\"]",
          "textarea",
          "[contenteditable=\"true\"]"
        ]
      }
    },
    {
      "id": "bilibili",
      "name": "B站专栏",
      "shortName": "B站专栏",
      "group": "social",
      "icon": "📺",
      "brandColor": "#FB7299",
      "editorUrl": "https://member.bilibili.com/platform/upload/text/edit",
      "loginUrl": "https://passport.bilibili.com/login",
      "matchPatterns": [
        "https://member.bilibili.com/*",
        "https://www.bilibili.com/*"
      ],
      "cookieDomains": [
        "https://www.bilibili.com",
        "https://member.bilibili.com"
      ],
      "authCookieNames": [
        "SESSDATA",
        "DedeUserID"
      ],
      "editorType": "rich-text",
      "popular": false,
      "fallbackHint": "B站专栏编辑器加载后，如正文在独立编辑区请点击后按 Ctrl+V / Cmd+V 粘贴",
      "selectors": {
        "title": [
          "textarea[placeholder*=\"请输入标题\"]",
          "input[placeholder*=\"请输入标题\"]",
          "input[placeholder*=\"标题\"]",
          "textarea[placeholder*=\"标题\"]"
        ],
        "body": [
          ".ql-editor",
          ".ProseMirror",
          "[contenteditable=\"true\"]",
          "textarea"
        ]
      }
    },
    {
      "id": "tieba",
      "name": "百度贴吧",
      "shortName": "百度贴吧",
      "group": "social",
      "icon": "🏷️",
      "brandColor": "#3385FF",
      "editorUrl": "https://tieba.baidu.com/",
      "loginUrl": "https://tieba.baidu.com/",
      "matchPatterns": [
        "https://tieba.baidu.com/*"
      ],
      "cookieDomains": [
        "https://tieba.baidu.com",
        "https://www.baidu.com"
      ],
      "authCookieNames": [
        "BDUSS",
        "BDUSS_BFESS"
      ],
      "editorType": "rich-text",
      "popular": false,
      "fallbackHint": "进入目标贴吧并滑到底部发帖框后，点顶部条「重新填充」或按 Ctrl+V / Cmd+V 粘贴",
      "selectors": {
        "title": [
          "input[name=\"title\"]",
          "input.editor_textfield",
          "input[placeholder*=\"请填写标题\"]",
          "input[placeholder*=\"标题\"]"
        ],
        "body": [
          "#ueditor_replace",
          ".edui-body-container",
          "[contenteditable=\"true\"]",
          "textarea"
        ]
      }
    },
    {
      "id": "dayu",
      "name": "大鱼号",
      "shortName": "大鱼号",
      "group": "social",
      "icon": "🐋",
      "brandColor": "#FF6A00",
      "editorUrl": "https://mp.dayu.com/dashboard/article/write",
      "loginUrl": "https://mp.dayu.com/",
      "matchPatterns": [
        "https://mp.dayu.com/*"
      ],
      "cookieDomains": [
        "https://mp.dayu.com"
      ],
      "authCookieNames": [
        "dayu_session",
        "uc_session",
        "token",
        "cna"
      ],
      "editorType": "rich-text",
      "popular": false,
      "fallbackHint": "大鱼号创作页加载后，点击正文框按 Ctrl+V / Cmd+V 即可粘贴",
      "selectors": {
        "title": [
          ".article-write_box-title input",
          "input[placeholder*=\"请输入标题\"]",
          "input[placeholder*=\"标题\"]",
          "textarea[placeholder*=\"标题\"]"
        ],
        "body": [
          ".ProseMirror",
          ".ql-editor",
          ".edui-body-container",
          "[contenteditable=\"true\"]"
        ],
        "iframeBody": [
          "#ueditor_0",
          "iframe[id*=\"ueditor\"]"
        ]
      }
    },
    {
      "id": "jianshu",
      "name": "简书",
      "shortName": "简书",
      "group": "knowledge",
      "icon": "✍️",
      "brandColor": "#EA6F5A",
      "editorUrl": "https://www.jianshu.com/writer",
      "loginUrl": "https://www.jianshu.com/sign_in",
      "matchPatterns": [
        "https://www.jianshu.com/*"
      ],
      "cookieDomains": [
        "https://www.jianshu.com"
      ],
      "authCookieNames": [
        "remember_user_token",
        "_m7e_session_core"
      ],
      "editorType": "markdown",
      "popular": false,
      "fallbackHint": "简书请先在左侧点击「新建文章」，再点顶部「重新填充」或按 Ctrl+V / Cmd+V 粘贴",
      "selectors": {
        "title": [
          "input._24i7u",
          "input[placeholder*=\"无标题\"]",
          "input[placeholder*=\"标题\"]",
          "input[type=\"text\"]"
        ],
        "body": [
          "#arthur-editor",
          "textarea._3swFR",
          "textarea.kalamu-area",
          ".kalamu-area",
          "textarea",
          "[contenteditable=\"true\"]"
        ]
      }
    },
    {
      "id": "douban",
      "name": "豆瓣日记",
      "shortName": "豆瓣日记",
      "group": "knowledge",
      "icon": "🌿",
      "brandColor": "#00B51D",
      "editorUrl": "https://www.douban.com/note/create",
      "loginUrl": "https://accounts.douban.com/passport/login",
      "matchPatterns": [
        "https://www.douban.com/*"
      ],
      "cookieDomains": [
        "https://www.douban.com",
        "https://douban.com"
      ],
      "authCookieNames": [
        "dbcl2",
        "ck"
      ],
      "editorType": "rich-text",
      "popular": false,
      "fallbackHint": "豆瓣日记正文已复制到剪贴板，点击编辑区按 Ctrl+V / Cmd+V 即可粘贴",
      "selectors": {
        "title": [
          ".note-editor-input",
          "textarea[placeholder*=\"添加标题\"]",
          "input[name=\"note_title\"]",
          "textarea[placeholder*=\"标题\"]",
          "input[placeholder*=\"标题\"]"
        ],
        "body": [
          ".public-DraftEditor-content",
          ".ProseMirror",
          "[contenteditable=\"true\"]",
          "textarea"
        ]
      }
    },
    {
      "id": "xueqiu",
      "name": "雪球专栏",
      "shortName": "雪球",
      "group": "knowledge",
      "icon": "❄️",
      "brandColor": "#1369BF",
      "editorUrl": "https://xueqiu.com/",
      "loginUrl": "https://xueqiu.com/",
      "matchPatterns": [
        "https://xueqiu.com/*",
        "https://*.xueqiu.com/*"
      ],
      "cookieDomains": [
        "https://xueqiu.com"
      ],
      "authCookieNames": [
        "xq_a_token",
        "u"
      ],
      "editorType": "short-post",
      "popular": false,
      "fallbackHint": "在雪球页面点「发帖 / 写专栏」后，点顶部条「重新填充」或按 Ctrl+V / Cmd+V 粘贴",
      "selectors": {
        "title": [
          "input[placeholder*=\"输入标题\"]",
          "input[placeholder*=\"标题\"]"
        ],
        "body": [
          ".medium-editor-element",
          ".ProseMirror",
          "[contenteditable=\"true\"]",
          "textarea"
        ]
      }
    },
    {
      "id": "yidian",
      "name": "一点资讯 / 一点号",
      "shortName": "一点号",
      "group": "knowledge",
      "icon": "💡",
      "brandColor": "#FF4D4F",
      "editorUrl": "https://mp.yidianzixun.com/#/Writing/articleEditor",
      "loginUrl": "https://mp.yidianzixun.com/",
      "matchPatterns": [
        "https://mp.yidianzixun.com/*"
      ],
      "cookieDomains": [
        "https://mp.yidianzixun.com"
      ],
      "authCookieNames": [
        "JSESSIONID",
        "mp_token",
        "uid"
      ],
      "editorType": "rich-text",
      "popular": false,
      "fallbackHint": "一点号编辑器加载后，点击正文框按 Ctrl+V / Cmd+V 即可粘贴",
      "selectors": {
        "title": [
          "input[placeholder*=\"请输入标题\"]",
          "input[placeholder*=\"标题\"]",
          "textarea[placeholder*=\"标题\"]"
        ],
        "body": [
          ".ql-editor",
          ".ProseMirror",
          ".edui-body-container",
          "[contenteditable=\"true\"]"
        ],
        "iframeBody": [
          "#ueditor_0",
          "iframe[id*=\"ueditor\"]"
        ]
      }
    },
    {
      "id": "csdn",
      "name": "CSDN 博客",
      "shortName": "CSDN",
      "group": "tech",
      "icon": "💻",
      "brandColor": "#FC5531",
      "editorUrl": "https://editor.csdn.net/md/",
      "loginUrl": "https://passport.csdn.net/login",
      "matchPatterns": [
        "https://editor.csdn.net/*",
        "https://blog.csdn.net/*",
        "https://mp.csdn.net/*"
      ],
      "cookieDomains": [
        "https://editor.csdn.net",
        "https://csdn.net"
      ],
      "authCookieNames": [
        "UserToken",
        "UserName"
      ],
      "editorType": "markdown",
      "popular": true,
      "fallbackHint": "CSDN Markdown 编辑器就绪后，点击左侧写作区按 Ctrl+V / Cmd+V 即可粘贴",
      "selectors": {
        "title": [
          ".article-bar__title",
          "input[placeholder*=\"请输入文章标题\"]",
          "input[placeholder*=\"标题\"]"
        ],
        "body": [
          ".editor__inner[contenteditable=\"true\"]",
          ".CodeMirror",
          ".CodeMirror textarea",
          "textarea",
          "[contenteditable=\"true\"]"
        ]
      }
    },
    {
      "id": "juejin",
      "name": "稀土掘金",
      "shortName": "掘金",
      "group": "tech",
      "icon": "💎",
      "brandColor": "#1E80FF",
      "editorUrl": "https://juejin.cn/editor/drafts/new",
      "loginUrl": "https://juejin.cn/login",
      "matchPatterns": [
        "https://juejin.cn/*"
      ],
      "cookieDomains": [
        "https://juejin.cn"
      ],
      "authCookieNames": [
        "sessionid",
        "sessionid_ss"
      ],
      "editorType": "markdown",
      "popular": true,
      "fallbackHint": "掘金使用 Markdown 编辑器，若未自动写入请点击左侧编辑区按 Ctrl+V / Cmd+V",
      "selectors": {
        "title": [
          "input.title-input",
          "input[placeholder*=\"输入文章标题\"]",
          "input[placeholder*=\"标题\"]"
        ],
        "body": [
          ".bytemd-editor .CodeMirror",
          ".CodeMirror",
          ".CodeMirror textarea",
          "textarea",
          "[contenteditable=\"true\"]"
        ]
      }
    },
    {
      "id": "cnblogs",
      "name": "博客园",
      "shortName": "博客园",
      "group": "tech",
      "icon": "🌳",
      "brandColor": "#2E7ACC",
      "editorUrl": "https://i.cnblogs.com/posts/edit",
      "loginUrl": "https://account.cnblogs.com/signin",
      "matchPatterns": [
        "https://i.cnblogs.com/*"
      ],
      "cookieDomains": [
        "https://i.cnblogs.com",
        "https://www.cnblogs.com"
      ],
      "authCookieNames": [
        ".Cnblogs.AspNetCore.Cookies",
        ".CNBlogsCookie"
      ],
      "editorType": "markdown",
      "popular": false,
      "fallbackHint": "博客园编辑页加载完毕后，点击正文区按 Ctrl+V / Cmd+V 即可粘贴",
      "selectors": {
        "title": [
          "#post-title",
          "input[placeholder*=\"标题\"]",
          "input[name=\"title\"]"
        ],
        "body": [
          "#md-editor",
          ".CodeMirror",
          "textarea.markdown-editor",
          "textarea",
          "[contenteditable=\"true\"]"
        ],
        "iframeBody": [
          "#Editor_Edit_EditorBody_ifr",
          "iframe.tox-edit-area__iframe",
          "iframe[id*=\"mce\"]"
        ]
      }
    },
    {
      "id": "oschina",
      "name": "开源中国",
      "shortName": "开源中国",
      "group": "tech",
      "icon": "🐙",
      "brandColor": "#21B351",
      "editorUrl": "https://my.oschina.net/blog/write",
      "loginUrl": "https://www.oschina.net/home/login",
      "matchPatterns": [
        "https://my.oschina.net/*",
        "https://www.oschina.net/*"
      ],
      "cookieDomains": [
        "https://my.oschina.net",
        "https://www.oschina.net"
      ],
      "authCookieNames": [
        "oscid",
        "_user_behavior_"
      ],
      "editorType": "markdown",
      "popular": false,
      "fallbackHint": "开源中国博客写作页打开后，如正文未写入请按 Ctrl+V / Cmd+V 粘贴",
      "selectors": {
        "title": [
          "input[name=\"title\"]",
          "input[placeholder*=\"请输入文章标题\"]",
          "input[placeholder*=\"标题\"]"
        ],
        "body": [
          ".CodeMirror",
          ".ck-editor__editable",
          "textarea[name=\"content\"]",
          "[contenteditable=\"true\"]",
          "textarea"
        ],
        "iframeBody": [
          "iframe.cke_wysiwyg_frame",
          "iframe[title*=\"富文本\"]"
        ]
      }
    },
    {
      "id": "segmentfault",
      "name": "思否 SegmentFault",
      "shortName": "思否",
      "group": "tech",
      "icon": "🟩",
      "brandColor": "#009A61",
      "editorUrl": "https://segmentfault.com/write",
      "loginUrl": "https://segmentfault.com/user/login",
      "matchPatterns": [
        "https://segmentfault.com/*"
      ],
      "cookieDomains": [
        "https://segmentfault.com"
      ],
      "authCookieNames": [
        "PHPSESSID",
        "sf_remember"
      ],
      "editorType": "markdown",
      "popular": false,
      "fallbackHint": "思否写作页就绪后，点击左侧 Markdown 编辑区按 Ctrl+V / Cmd+V 即可粘贴",
      "selectors": {
        "title": [
          "input[name=\"title\"]",
          "input[placeholder*=\"请输入标题\"]",
          "input[placeholder*=\"标题\"]"
        ],
        "body": [
          ".CodeMirror",
          ".codemirror-editor",
          "textarea[name=\"text\"]",
          "textarea",
          "[contenteditable=\"true\"]"
        ]
      }
    },
    {
      "id": "cto51",
      "name": "51CTO 博客",
      "shortName": "51CTO",
      "group": "tech",
      "icon": "🛠️",
      "brandColor": "#E63946",
      "editorUrl": "https://blog.51cto.com/blogger/publish",
      "loginUrl": "https://home.51cto.com/index",
      "matchPatterns": [
        "https://blog.51cto.com/*"
      ],
      "cookieDomains": [
        "https://blog.51cto.com",
        "https://home.51cto.com"
      ],
      "authCookieNames": [
        "www51cto",
        "identity",
        "uid"
      ],
      "editorType": "markdown",
      "popular": false,
      "fallbackHint": "51CTO 博客编辑页加载后，如正文未写入请点击编辑框按 Ctrl+V / Cmd+V",
      "selectors": {
        "title": [
          "#title",
          "input[name=\"title\"]",
          "input[placeholder*=\"请输入标题\"]",
          "input[placeholder*=\"标题\"]"
        ],
        "body": [
          ".CodeMirror",
          ".editormd-markdown-textarea",
          ".ck-editor__editable",
          "textarea",
          "[contenteditable=\"true\"]"
        ]
      }
    }
  ],
  "popularIds": [
    "wechat",
    "zhihu",
    "toutiao",
    "baijiahao",
    "xiaohongshu",
    "weibo",
    "csdn",
    "juejin"
  ],
  "editorTypeLabels": {
    "rich-text": "富文本",
    "markdown": "Markdown",
    "short-post": "图文动态"
  }
};
})(typeof globalThis !== 'undefined' ? globalThis : self);
