import clsx from 'clsx'
import { useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslate } from '../../i18n/index.js'
import {
  MODEL_THINKING_LEVELS,
  resolveThinkingLevel,
  type ChatModel,
  type ThinkingLevel,
} from '../../services/api/types.js'
import { setEffort, setModel, setThinking, useSettings } from '../../services/settings.js'
import { useAnchoredPosition, useDismiss } from '../base/anchored.js'
import { IconCheckOutline16, IconChevronDownOutline14 } from '../base/icons.js'
import styles from './ModelEffortPicker.module.css'

type Translate = ReturnType<typeof useTranslate>

type ModelMeta = {
  value: ChatModel
  shortLabel: string
  title: string
  subtitle: string
}

const getModels = (t: Translate): ModelMeta[] => [
  {
    value: 'gemini-4-hydrogen',
    shortLabel: t('modelHydrogenShort'),
    title: t('modelHydrogenDesc'),
    subtitle: t('modelHydrogen'),
  },
  {
    value: 'gemini-3.8-flash',
    shortLabel: t('modelFlash38Short'),
    title: t('modelFlash38Desc'),
    subtitle: t('modelFlash38'),
  },
  {
    value: 'gemini-3.6-flash',
    shortLabel: t('modelFlash36Short'),
    title: t('modelFlash36Desc'),
    subtitle: t('modelFlash36'),
  },
  {
    value: 'gemini-3.5-flash-lite',
    shortLabel: t('modelFlashLite35Short'),
    title: t('modelFlashLite35Desc'),
    subtitle: t('modelFlashLite35'),
  },
  {
    value: 'gemini-3.1-flash-lite',
    shortLabel: t('modelFlashLite31Short'),
    title: t('modelFlashLite31Desc'),
    subtitle: t('modelFlashLite31'),
  },
  {
    value: 'gemini-3-flash-preview',
    shortLabel: t('modelFlash3Short'),
    title: t('modelFlash3Desc'),
    subtitle: t('modelFlash3'),
  },
  {
    value: 'gemma-4-31b-it',
    shortLabel: t('modelGemma31bShort'),
    title: t('modelGemma31bDesc'),
    subtitle: t('modelGemma31b'),
  },
  {
    value: 'gemma-4-26b-a4b-it',
    shortLabel: t('modelGemma26bShort'),
    title: t('modelGemma26bDesc'),
    subtitle: t('modelGemma26b'),
  },
]

const EFFORT_KEYS: Record<
  ThinkingLevel,
  {
    label: 'effortMinimal' | 'effortLow' | 'effortMedium' | 'effortHigh' | 'effortXHigh'
    desc:
      | 'effortMinimalDesc'
      | 'effortLowDesc'
      | 'effortMediumDesc'
      | 'effortHighDesc'
      | 'effortXHighDesc'
  }
> = {
  minimal: { label: 'effortMinimal', desc: 'effortMinimalDesc' },
  low: { label: 'effortLow', desc: 'effortLowDesc' },
  medium: { label: 'effortMedium', desc: 'effortMediumDesc' },
  high: { label: 'effortHigh', desc: 'effortHighDesc' },
  xhigh: { label: 'effortXHigh', desc: 'effortXHighDesc' },
}

/** 左上角模型与推理强度合并选择器：顶部显示「模型 强度 ∨」，点击弹出分组浮层 */
export const ModelEffortPicker = ({ className }: { className?: string }) => {
  const t = useTranslate()
  const model = useSettings((state) => state.model)
  const effort = useSettings((state) => state.effort)
  const thinking = useSettings((state) => state.thinking)
  const [open, setOpen] = useState(false)

  const resolvedEffort = resolveThinkingLevel(model, effort)
  const models = getModels(t)
  const currentModel = models.find((item) => item.value === model) ?? models[0]
  const supportedEfforts = MODEL_THINKING_LEVELS[model]

  const { anchorRef, floatingRef, position } = useAnchoredPosition<
    HTMLButtonElement,
    HTMLDivElement
  >(open, {
    side: 'bottom',
    align: 'start',
    offset: 6,
    measureKey: `${model}:${resolvedEffort}`,
  })
  useDismiss(open, [anchorRef, floatingRef], () => setOpen(false))

  return (
    <>
      <button
        ref={anchorRef}
        type="button"
        className={clsx(styles.trigger, className)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`${t('modelSwitch')} / ${t('effortSwitch')}`}
        onClick={() => setOpen((value) => !value)}
      >
        <span className={styles.modelName}>{currentModel.shortLabel}</span>
        {thinking ? (
          <span className={styles.effortLabel}>{t(EFFORT_KEYS[resolvedEffort].label)}</span>
        ) : null}
        <span className={clsx(styles.chevron, open && styles.chevronOpen)} aria-hidden>
          <IconChevronDownOutline14 />
        </span>
      </button>
      {open
        ? createPortal(
            <div
              ref={floatingRef}
              className={styles.popover}
              style={position ? { top: position.top, left: position.left } : { visibility: 'hidden' }}
              role="menu"
            >
              <div className={styles.section} role="group" aria-label={t('modelSwitch')}>
                {models.map((item) => {
                  const selected = item.value === model
                  return (
                    <button
                      key={item.value}
                      type="button"
                      role="menuitemradio"
                      aria-checked={selected}
                      className={styles.item}
                      onClick={() => {
                        setModel(item.value)
                        setOpen(false)
                      }}
                    >
                      <span className={styles.checkSlot} aria-hidden>
                        {selected ? <IconCheckOutline16 /> : null}
                      </span>
                      <span className={styles.itemText}>
                        <span className={styles.itemTitle}>{item.title}</span>
                        <span className={styles.itemSub}>{item.subtitle}</span>
                      </span>
                    </button>
                  )
                })}
              </div>
              <div className={styles.divider} role="separator" />
              <div className={styles.section} role="group" aria-label={t('effortSwitch')}>
                {supportedEfforts.map((level) => {
                  const selected = thinking && resolvedEffort === level
                  return (
                    <button
                      key={level}
                      type="button"
                      role="menuitemradio"
                      aria-checked={selected}
                      className={styles.item}
                      onClick={() => {
                        setEffort(level)
                        if (!thinking) {
                          setThinking(true)
                        }
                        setOpen(false)
                      }}
                    >
                      <span className={styles.checkSlot} aria-hidden>
                        {selected ? <IconCheckOutline16 /> : null}
                      </span>
                      <span className={styles.itemText}>
                        <span className={styles.itemTitle}>{t(EFFORT_KEYS[level].label)}</span>
                        <span className={styles.itemSub}>{t(EFFORT_KEYS[level].desc)}</span>
                      </span>
                    </button>
                  )
                })}
              </div>
            </div>,
            document.body
          )
        : null}
    </>
  )
}
