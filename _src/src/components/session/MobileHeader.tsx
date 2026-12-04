import {
  IconEllipsisOutline16,
  IconMenuOutline20,
  IconNewChatOutline20,
} from '../base/icons.js'
import { useTranslate } from '../../i18n/index.js'
import { newChat } from '../../services/chat/store.js'
import { IconButton } from '../base/IconButton.js'
import { openSettings } from '../settings/settingsDialogState.js'
import { openMobileSider } from '../sider/mobileSiderState.js'
import { ModelEffortPicker } from './ModelEffortPicker.js'
import styles from './MobileHeader.module.css'

/** 移动端顶栏：左侧菜单 + 模型与推理强度选择器，右侧新对话与设置入口 */
export const MobileHeader = ({ showNewChat = false }: { showNewChat?: boolean }) => {
  const t = useTranslate()
  return (
    <header className={styles.header}>
      <div className={styles.left}>
        <IconButton
          size="xl"
          tone="primary"
          icon={<IconMenuOutline20 />}
          aria-label={t('expandSiderbarButton')}
          onClick={openMobileSider}
        />
        <ModelEffortPicker className={styles.picker} />
      </div>
      <div className={styles.right}>
        {showNewChat ? (
          <IconButton
            size="xl"
            tone="primary"
            icon={<IconNewChatOutline20 />}
            aria-label={t('newChat')}
            onClick={newChat}
          />
        ) : null}
        <IconButton
          size="xl"
          tone="primary"
          icon={<IconEllipsisOutline16 />}
          aria-label={t('settings')}
          onClick={() => openSettings('general')}
        />
      </div>
    </header>
  )
}
