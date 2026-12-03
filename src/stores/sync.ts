import { computed, ref, watch } from 'vue'
import { defineStore } from 'pinia'
import type { Session, SupabaseClient } from '@supabase/supabase-js'
import { syncNotes } from '../data/sync-engine'
import { useNotesStore } from './notes'

const PROFILE_KEY = 'omega-cloud-profile'
const LAST_SYNC_KEY = 'omega-cloud-last-sync'

interface Profile { url: string; key: string; email: string; enabled: boolean }

function readProfile(): Profile | null {
  try {
    const value = JSON.parse(localStorage.getItem(PROFILE_KEY) ?? 'null')
    return value && typeof value.url === 'string' && typeof value.key === 'string' && typeof value.email === 'string'
      ? value : null
  } catch {
    return null
  }
}

function errorMessage(error: unknown): string {
  const info = error as { message?: string; code?: string; status?: number } | undefined
  if (info?.code === 'PGRST205' || info?.code === 'PGRST202' || info?.code === '42P01') return '请先在项目后台安装笔记同步表。'
  if (info?.code === '42501' || info?.status === 401) return '云端拒绝了请求，请检查登录和数据库权限。'
  if (info?.code === 'invalid_credentials') return '邮箱或密码不正确。'
  if (info?.code === 'email_not_confirmed') return '请先验证账号邮箱。'
  return info?.message || (typeof error === 'string' ? error : '同步失败，请稍后重试。')
}

export const useSyncStore = defineStore('sync', () => {
  const notes = useNotesStore()
  const profile = ref(readProfile())
  const connected = ref(false)
  const working = ref(false)
  const syncing = ref(false)
  const online = ref(navigator.onLine)
  const error = ref('')
  const conflicts = ref(0)
  const lastSync = ref(localStorage.getItem(LAST_SYNC_KEY) || '')
  const email = computed(() => profile.value?.email ?? '')
  let client: SupabaseClient | undefined
  let unsubscribe: (() => void) | undefined
  let session: Session | null = null
  let running: Promise<void> | undefined
  let runningController: AbortController | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let started = false

  function setProfile(value: Profile) {
    localStorage.setItem(PROFILE_KEY, JSON.stringify(value))
    profile.value = value
  }

  function attach(target: SupabaseClient, userId: string, current: Session | null) {
    unsubscribe?.()
    client = target
    session = current?.user.id === userId ? current : null
    connected.value = session !== null
    const subscription = target.auth.onAuthStateChange((event, newSession) => {
      session = newSession?.user.id === userId ? newSession : null
      connected.value = session !== null
      if (!session && event === 'SIGNED_OUT' && profile.value?.enabled && !working.value) {
        error.value = '登录已失效。请重新登录以继续同步。'
      }
    }).data.subscription
    unsubscribe = () => subscription.unsubscribe()
  }

  async function start() {
    if (started) return
    started = true
    window.addEventListener('online', () => { online.value = true; schedule(0) })
    window.addEventListener('offline', () => { online.value = false })
    window.addEventListener('focus', () => schedule(0))
    document.addEventListener('visibilitychange', () => { if (!document.hidden) schedule(0) })
    setInterval(() => { if (!document.hidden) schedule(0) }, 45_000)
    watch(() => notes.getVaultRecords(), () => {
      if (notes.pendingSyncCount && !syncing.value) schedule()
    })

    const saved = profile.value
    if (!saved?.enabled) return
    try {
      await notes.init()
      if (!notes.binding || notes.binding.url !== saved.url) return
      const { createCloudClient } = await import('../data/supabase-cloud')
      const target = createCloudClient(saved.url, saved.key)
      const { data, error: authError } = await target.auth.getSession()
      if (authError) throw authError
      attach(target, notes.binding.userId, data.session)
      if (!data.session) error.value = '请登录以继续同步。'
      schedule(0)
    } catch (failure) {
      error.value = errorMessage(failure)
    }
  }

  function schedule(delay = 1200) {
    if (!connected.value || !online.value || working.value) return
    clearTimeout(timer)
    timer = setTimeout(() => { void syncNow() }, delay)
  }

  function syncNow(): Promise<void> {
    if (running) return running
    if (!online.value || working.value || !client || !session || !notes.binding || session.user.id !== notes.binding.userId) {
      return Promise.resolve()
    }
    const userId = session.user.id
    const url = notes.binding.url
    const target = client
    const run = async () => {
      if (working.value || !connected.value) return
      const controller = new AbortController()
      runningController = controller
      syncing.value = true
      error.value = ''
      try {
        const { supabaseNotes } = await import('../data/supabase-cloud')
        const result = await syncNotes({
          getRecords: () => notes.getVaultRecords(),
          edit: reducer => notes.editVault(snapshot => {
            if (snapshot.binding?.userId !== userId || snapshot.binding.url !== url) {
              throw new Error('笔记库的云端连接已变更。')
            }
            return reducer(snapshot.records)
          }),
        }, supabaseNotes(target, userId, controller.signal))
        conflicts.value += result.conflicts
        lastSync.value = new Date().toISOString()
        localStorage.setItem(LAST_SYNC_KEY, lastSync.value)
      } catch (failure) {
        error.value = errorMessage(failure)
      } finally {
        runningController = undefined
        syncing.value = false
      }
    }
    async function withLock() {
      if (!navigator.locks) return run()
      await navigator.locks.request('omega-notes-cloud-sync', { ifAvailable: true }, async lock => {
        if (lock) await run()
      })
    }
    const operation = withLock()
      .catch(failure => { error.value = errorMessage(failure) })
      .finally(() => {
        running = undefined
        if (notes.pendingSyncCount && !error.value) schedule(2500)
      })
    running = operation
    return operation
  }

  async function signIn(input: { url: string; key: string; email: string; password: string }) {
    if (working.value || connected.value) return
    working.value = true
    error.value = ''
    let target: SupabaseClient | undefined
    try {
      await notes.init()
      const { createCloudClient, normalizeCloudUrl, validatePublishableKey } = await import('../data/supabase-cloud')
      const url = normalizeCloudUrl(input.url)
      const key = validatePublishableKey(input.key)
      if (notes.binding && notes.binding.url !== url) throw new Error('此笔记库已绑定到原来的云端项目。')
      unsubscribe?.()
      unsubscribe = undefined
      await client?.auth.stopAutoRefresh()
      target = createCloudClient(url, key)
      const { data, error: authError } = await target.auth.signInWithPassword({ email: input.email.trim(), password: input.password })
      if (authError) throw authError
      if (!data.session || !data.user) throw new Error('未能取得登录会话。')
      const userId = data.user.id
      if (notes.binding && notes.binding.userId !== userId) throw new Error('请使用此笔记库原来绑定的账号。')
      const { error: tableError } = await target.from('omega_notes').select('note_id').eq('user_id', userId).limit(1)
      if (tableError) throw tableError
      await notes.editVault(snapshot => {
        if (snapshot.binding && (snapshot.binding.url !== url || snapshot.binding.userId !== userId)) {
          throw new Error('此笔记库已绑定到另一个账号。')
        }
        return { value: undefined, binding: snapshot.binding ? undefined : { url, userId } }
      })
      setProfile({ url, key, email: data.user.email ?? input.email.trim(), enabled: true })
      attach(target, userId, data.session)
    } catch (failure) {
      if (target) {
        await target.auth.signOut({ scope: 'local' }).catch(() => undefined)
        await target.auth.stopAutoRefresh()
      }
      error.value = errorMessage(failure)
    } finally {
      working.value = false
      schedule(0)
    }
  }

  async function signOut() {
    working.value = true
    clearTimeout(timer)
    runningController?.abort()
    try {
      await running
      if (profile.value) setProfile({ ...profile.value, enabled: false })
      unsubscribe?.()
      unsubscribe = undefined
      if (client) {
        await client.auth.signOut({ scope: 'local' }).catch(() => undefined)
        await client.auth.stopAutoRefresh()
      }
      const { AUTH_STORAGE_KEY } = await import('../data/supabase-cloud')
      localStorage.removeItem(AUTH_STORAGE_KEY)
    } finally {
      client = undefined
      session = null
      connected.value = false
      error.value = ''
      conflicts.value = 0
      working.value = false
    }
  }

  return { profile, connected, working, syncing, online, error, lastSync, conflicts, email, start, signIn, signOut, syncNow }
})
