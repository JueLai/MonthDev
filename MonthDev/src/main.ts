// 先加载 Monaco 中文语言包，保证懒加载的编辑器菜单使用中文
import 'monaco-editor/nls/lang/zh-cn.js'
import { createApp } from 'vue'
import './styles/tokens.css'
import './style.css'
import './utils/theme'
import App from './App.vue'
import router from './router'
import pinia from './stores'
import { installTooltip } from './utils/tooltip'
import { installGlobalContextMenu } from './utils/globalContextMenu'

installTooltip()
installGlobalContextMenu()

createApp(App).use(pinia).use(router).mount('#app')
