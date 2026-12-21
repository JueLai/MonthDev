import { computed, reactive, ref } from 'vue'
import { defineStore } from 'pinia'
import * as gitApi from '../api/git'
import { publishGiteaRepo } from '../api/gitea'
import type {
  BranchList,
  CommitDetail,
  GitChange,
  GitCommit,
  GitRemote,
  GitRepo,
  GitSummary,
  GitignoreFile,
  PushInput,
  RemoteInput,
} from '../api/git'
import { getErrorMessage, type ApiError } from '../api/client'

const PAGE_SIZE = 30

export const useVersionStore = defineStore('version', () => {
  const projectId = ref('')
  const repo = ref('')
  const repos = ref<GitRepo[]>([])

  const summary = ref<GitSummary | null>(null)
  const branches = ref<BranchList | null>(null)
  const remotes = ref<GitRemote[]>([])
  const commits = ref<GitCommit[]>([])
  const commitTotal = ref(0)
  const commitPage = ref(1)
  const hasMore = ref(false)
  const filters = reactive({ branch: '', query: '', author: '', date: '' })

  const changes = ref<GitChange[]>([])
  const stagedChanges = computed(() => changes.value.filter((change) => change.staged))
  const unstagedChanges = computed(() => changes.value.filter((change) => !change.staged))

  const gitignores = ref<GitignoreFile[]>([])

  const detail = ref<CommitDetail | null>(null)
  const detailOpen = ref(false)
  const detailLoading = ref(false)
  const diff = ref<{ path: string; patch: string } | null>(null)
  const diffLoading = ref(false)
  const activePath = ref('')

  const changeOpen = ref(false)
  const changePath = ref('')
  const changeStaged = ref(false)
  const changePatch = ref('')
  const changeBinary = ref(false)
  const changeLoading = ref(false)

  const loading = reactive({
    repos: false,
    summary: true,
    branches: false,
    remotes: false,
    commits: false,
    changes: false,
  })
  const busy = ref('')
  const error = ref('')
  const notice = ref('')
  const repoError = ref('')

  let loadToken = 0

  const branchOptions = computed(() => [
    { label: '所有分支', value: '' },
    ...(branches.value?.local ?? [])
      .filter((branch) => branch.has_commit)
      .map((branch) => ({
        label: branch.name,
        value: branch.name,
      })),
  ])

  /** 当前项目 + 当前仓库，用于丢弃切换过程中迟到的响应。 */
  function scope() {
    return `${projectId.value}::${repo.value}`
  }

  function clearError() {
    error.value = ''
  }

  function clearNotice() {
    notice.value = ''
  }

  function resetState() {
    summary.value = null
    branches.value = null
    remotes.value = []
    commits.value = []
    commitTotal.value = 0
    commitPage.value = 1
    hasMore.value = false
    filters.branch = ''
    filters.query = ''
    filters.author = ''
    filters.date = ''
    changes.value = []
    gitignores.value = []
    closeCommit()
    closeChange()
    error.value = ''
    notice.value = ''
    repoError.value = ''
  }

  /**
   * 加载项目下的 Git 状态。silent 为 true 且已有同项目数据时走静默刷新：
   * 不清空 store、不展示骨架屏，仅在后台替换数据。
   */
  async function loadAll(id: string, options: { silent?: boolean } = {}) {
    if (!id) return
    const token = ++loadToken
    const keep = Boolean(options.silent) && id === projectId.value && repos.value.length > 0
    const switched = id !== projectId.value
    if (switched) repo.value = ''

    if (!keep) loading.repos = true
    let list: GitRepo[] = []
    let failed = false
    try {
      list = await gitApi.fetchRepos(id)
    } catch (err) {
      failed = true
      if (token === loadToken && !keep) error.value = getErrorMessage(err)
    } finally {
      if (token === loadToken && !keep) loading.repos = false
    }
    if (token !== loadToken) return
    // 静默刷新失败时保留已有数据，不打断当前页面
    if (keep && failed) return

    const next = list.find((item) => item.path === repo.value) ?? list[0]
    const reuse = keep && Boolean(next) && next.path === repo.value
    projectId.value = id
    repos.value = list
    if (!reuse) resetState()

    if (!next) {
      loading.summary = false
      repoError.value = '该项目还没有 Git 仓库'
      return
    }

    repo.value = next.path
    await loadRepo(reuse)
  }

  async function loadRepo(silent = false) {
    const key = scope()
    const valid = () => key === scope()
    if (!silent) loading.summary = true
    try {
      const data = await gitApi.fetchSummary(projectId.value, repo.value)
      if (!valid()) return
      summary.value = data
      // 已经往下翻过页时，静默刷新不重置提交列表，避免把已加载的历史收起来
      const jobs = [loadBranches(silent), loadRemotes(silent), loadChanges(silent), loadGitignores()]
      if (!silent || commitPage.value === 1) jobs.push(loadCommits(true, silent))
      await Promise.all(jobs)
    } catch (err) {
      if (!valid()) return
      if ((err as ApiError)?.status === 400) {
        repoError.value = getErrorMessage(err)
      } else if (!silent) {
        error.value = getErrorMessage(err)
      }
    } finally {
      if (valid() && !silent) loading.summary = false
    }
  }

  async function selectRepo(path: string) {
    if (path === repo.value || !repos.value.some((item) => item.path === path)) return
    loadToken += 1
    repo.value = path
    resetState()
    await loadRepo()
  }

  async function loadSummary() {
    if (!projectId.value) return
    const key = scope()
    loading.summary = true
    try {
      const data = await gitApi.fetchSummary(projectId.value, repo.value)
      if (key === scope()) summary.value = data
    } catch (err) {
      if (key === scope()) error.value = getErrorMessage(err)
    } finally {
      if (key === scope()) loading.summary = false
    }
  }

  async function reloadRepos() {
    if (!projectId.value) return
    const id = projectId.value
    try {
      const list = await gitApi.fetchRepos(id)
      if (id === projectId.value) repos.value = list
    } catch {
      // 仓库角标刷新失败不打扰用户，下次进入页面会重新拉取
    }
  }

  async function loadBranches(silent = false) {
    if (!projectId.value) return
    const key = scope()
    if (!silent) loading.branches = true
    try {
      const data = await gitApi.fetchBranches(projectId.value, repo.value)
      if (key === scope()) branches.value = data
    } catch (err) {
      if (key === scope() && !silent) error.value = getErrorMessage(err)
    } finally {
      if (key === scope() && !silent) loading.branches = false
    }
  }

  async function loadRemotes(silent = false) {
    if (!projectId.value) return
    const key = scope()
    if (!silent) loading.remotes = true
    try {
      const data = await gitApi.fetchRemotes(projectId.value, repo.value)
      if (key === scope()) remotes.value = data
    } catch (err) {
      if (key === scope() && !silent) error.value = getErrorMessage(err)
    } finally {
      if (key === scope() && !silent) loading.remotes = false
    }
  }

  async function loadChanges(silent = false) {
    if (!projectId.value) return
    const key = scope()
    if (!silent) loading.changes = true
    try {
      const data = await gitApi.fetchStatus(projectId.value, repo.value)
      if (key === scope()) changes.value = data.items
    } catch (err) {
      if (key === scope() && !silent) error.value = getErrorMessage(err)
    } finally {
      if (key === scope() && !silent) loading.changes = false
    }
  }

  async function loadGitignores() {
    if (!projectId.value) return
    const id = projectId.value
    try {
      const data = await gitApi.fetchGitignores(id)
      if (id === projectId.value) gitignores.value = data
    } catch (err) {
      if (id === projectId.value) error.value = getErrorMessage(err)
    }
  }

  async function loadCommits(reset = true, silent = false) {
    if (!projectId.value) return
    const key = scope()
    const page = reset ? 1 : commitPage.value + 1
    if (!silent) loading.commits = true
    try {
      const data = await gitApi.fetchCommits(projectId.value, {
        branch: filters.branch,
        q: filters.query,
        author: filters.author,
        date: filters.date,
        page,
        page_size: PAGE_SIZE,
        repo: repo.value,
      })
      if (key !== scope()) return
      if (reset) {
        commits.value = data.items
        commitPage.value = data.page
      } else {
        const seen = new Set(commits.value.map((commit) => commit.sha))
        commits.value = [
          ...commits.value,
          ...data.items.filter((commit) => !seen.has(commit.sha)),
        ]
        commitPage.value = data.page
      }
      commitTotal.value = data.total
      hasMore.value = data.has_more
    } catch (err) {
      if (key === scope() && !silent) error.value = getErrorMessage(err)
    } finally {
      if (key === scope() && !silent) loading.commits = false
    }
  }

  function setBranchFilter(value: string) {
    filters.branch = value
    loadCommits(true)
  }

  function setQuery(value: string) {
    filters.query = value
    loadCommits(true)
  }

  function setAuthorFilter(value: string) {
    filters.author = value
    loadCommits(true)
  }

  function setDateFilter(value: string) {
    filters.date = value
    loadCommits(true)
  }

  async function openCommit(sha: string) {
    if (!projectId.value) return
    const key = scope()
    detailOpen.value = true
    detailLoading.value = true
    detail.value = null
    diff.value = null
    activePath.value = ''
    try {
      const data = await gitApi.fetchCommit(projectId.value, sha, repo.value)
      if (key !== scope()) return
      detail.value = data
      if (data.files.length) await loadDiff(data.files[0].path)
    } catch (err) {
      if (key === scope()) error.value = getErrorMessage(err)
    } finally {
      if (key === scope()) detailLoading.value = false
    }
  }

  function closeCommit() {
    detailOpen.value = false
    detail.value = null
    detailLoading.value = false
    diff.value = null
    diffLoading.value = false
    activePath.value = ''
  }

  async function loadDiff(path: string) {
    if (!projectId.value || !detail.value) return
    const key = scope()
    activePath.value = path
    diffLoading.value = true
    try {
      const data = await gitApi.fetchCommitDiff(projectId.value, detail.value.sha, path, repo.value)
      if (key === scope()) diff.value = data
    } catch (err) {
      if (key !== scope()) return
      error.value = getErrorMessage(err)
      diff.value = null
    } finally {
      if (key === scope()) diffLoading.value = false
    }
  }

  async function openChange(path: string, staged: boolean) {
    if (!projectId.value) return
    const key = scope()
    changeOpen.value = true
    changePath.value = path
    changeStaged.value = staged
    changePatch.value = ''
    changeBinary.value = false
    changeLoading.value = true
    try {
      const data = await gitApi.fetchWorkDiff(projectId.value, path, staged, repo.value)
      if (key !== scope() || changePath.value !== data.path || changeStaged.value !== data.staged) {
        return
      }
      changePatch.value = data.patch
      changeBinary.value = data.binary
    } catch (err) {
      if (key === scope()) error.value = getErrorMessage(err)
    } finally {
      if (key === scope()) changeLoading.value = false
    }
  }

  function closeChange() {
    changeOpen.value = false
    changePath.value = ''
    changePatch.value = ''
    changeLoading.value = false
  }

  async function run<T>(
    name: string,
    action: () => Promise<T>,
    reload?: () => Promise<void>,
  ): Promise<T | undefined> {
    busy.value = name
    error.value = ''
    notice.value = ''
    try {
      const result = await action()
      if (reload) await reload()
      return result
    } catch (err) {
      error.value = getErrorMessage(err)
      return undefined
    } finally {
      busy.value = ''
    }
  }

  async function refreshRepoState() {
    await Promise.all([loadSummary(), loadBranches(), loadRemotes(), loadChanges(), reloadRepos()])
    await loadCommits(true)
  }

  /** 轮询在途标记，避免上一轮还没回来又发起下一轮 */
  let pollPending = false

  /**
   * 轮询用的静默刷新：只拉取会随时间变化的数据（摘要、分支、变更、提交第一页）。
   * 不改 loading 状态、不写 error，请求失败时保留现有数据，交由下一次轮询重试。
   */
  async function pollRefresh() {
    if (!projectId.value || busy.value || pollPending) return
    const key = scope()
    pollPending = true
    try {
      try {
        const data = await gitApi.fetchSummary(projectId.value, repo.value)
        if (key !== scope()) return
        summary.value = data
      } catch {
        return
      }
      const jobs = [loadBranches(true), loadChanges(true)]
      // 已往下翻过页时不动提交列表，避免把用户展开的历史收起来
      if (commitPage.value === 1) jobs.push(loadCommits(true, true))
      await Promise.all(jobs)
    } finally {
      pollPending = false
    }
  }

  async function checkoutBranch(branch: string) {
    if (!summary.value || branch === summary.value.branch) return
    await run('checkout', () => gitApi.checkoutBranch(projectId.value, branch, repo.value), async () => {
      await refreshRepoState()
    })
  }

  async function createBranch(name: string, checkout: boolean, remote = '') {
    const created = await run(
      'branch',
      () => gitApi.createBranch(projectId.value, name, checkout, repo.value),
      async () => {
        await refreshRepoState()
      },
    )
    if (!created || !remote) return created

    const pushed = await run(
      'push',
      () =>
        gitApi.pushBranch(
          projectId.value,
          {
            remote,
            local_branch: name,
            remote_branch: name,
            set_upstream: true,
            force_with_lease: false,
          },
          repo.value,
        ),
      async () => {
        await refreshRepoState()
      },
    )
    if (pushed) notice.value = `已创建远程分支 ${pushed.remote}/${pushed.remote_branch}`
    return created
  }

  async function deleteBranch(name: string) {
    await run(
      'branch',
      () => gitApi.deleteBranch(projectId.value, name, repo.value),
      async () => {
        if (filters.branch === name) filters.branch = ''
        await refreshRepoState()
      },
    )
  }

  async function deleteRemoteBranch(remote: string, branch: string) {
    const result = await run(
      'branch',
      () => gitApi.deleteRemoteBranch(projectId.value, branch, remote, repo.value),
      async () => {
        await refreshRepoState()
      },
    )
    if (result) notice.value = `已删除远程分支 ${result.remote}/${result.branch}`
  }

  async function stage(paths: string[]) {
    return run('stage', () => gitApi.stagePaths(projectId.value, paths, repo.value), refreshChanges)
  }

  async function unstage(paths: string[]) {
    return run('unstage', () => gitApi.unstagePaths(projectId.value, paths, repo.value), refreshChanges)
  }

  async function discard(paths: string[]) {
    return run('discard', () => gitApi.discardPaths(projectId.value, paths, repo.value), refreshChanges)
  }

  async function refreshChanges() {
    await Promise.all([loadChanges(), loadSummary(), reloadRepos()])
  }

  async function commit(message: string, body = '') {
    const text = message.trim()
    if (!text) return undefined
    const result = await run(
      'commit',
      () => gitApi.commitChanges(projectId.value, text, body.trim(), repo.value),
      async () => {
        await Promise.all([refreshChanges(), loadBranches()])
        await loadCommits(true)
        closeChange()
      },
    )
    if (result) notice.value = `已提交 ${result.short_sha}：${result.message}`
    return result
  }

  async function saveGitignore(path: string, content: string) {
    const saved = await run(
      'gitignore',
      () => gitApi.saveGitignore(projectId.value, path, content),
      async () => {
        await Promise.all([loadGitignores(), refreshChanges()])
      },
    )
    if (saved) notice.value = `已保存 ${saved.path}`
    return saved
  }

  async function fetchRemote(name = '') {
    await run('fetch', () => gitApi.fetchRemote(projectId.value, name, repo.value), async () => {
      await refreshRepoState()
    })
  }

  async function push(input: PushInput) {
    const result = await run(
      'push',
      () => gitApi.pushBranch(projectId.value, input, repo.value),
      async () => {
        await refreshRepoState()
      },
    )
    if (result) notice.value = `已推送到 ${result.remote}/${result.remote_branch}`
    return result
  }

  async function saveRemote(input: RemoteInput, current: string | null) {
    return run(
      'remote',
      () =>
        current
          ? gitApi.updateRemote(projectId.value, current, input, repo.value)
          : gitApi.addRemote(projectId.value, input, repo.value),
      async () => {
        await Promise.all([loadRemotes(), loadSummary()])
      },
    )
  }

  /** 在 Gitea 新建仓库并推送当前分支，成功后自动激活新远程。 */
  async function publishGitea(input: {
    instance: string
    name: string
    description: string
    private: boolean
    remote: string
  }) {
    const result = await run(
      'publish',
      () =>
        publishGiteaRepo({
          ...input,
          project_id: projectId.value,
          repo: repo.value,
          branch: summary.value?.branch ?? '',
        }),
      async () => {
        await refreshRepoState()
      },
    )
    if (result) {
      notice.value = `已创建 ${result.repo.full_name}，推送 ${result.branch} 完成`
    } else {
      // 建库成功但推送失败时，新远程已经加上了，刷新列表方便直接重试推送
      await loadRemotes()
    }
    return result
  }

  async function deleteRemote(name: string) {
    await run('remote', () => gitApi.removeRemote(projectId.value, name, repo.value), async () => {
      await Promise.all([loadRemotes(), loadSummary()])
    })
  }

  async function activateRemote(name: string) {
    await run('activate', () => gitApi.activateRemote(projectId.value, name, repo.value), async () => {
      await Promise.all([loadRemotes(), loadSummary()])
    })
  }

  async function testRemote(name: string) {
    busy.value = 'test'
    error.value = ''
    notice.value = ''
    try {
      const data = await gitApi.testRemote(projectId.value, name, repo.value)
      notice.value = `连接成功，共 ${data.refs} 个引用`
      return true
    } catch (err) {
      error.value = getErrorMessage(err)
      return false
    } finally {
      busy.value = ''
    }
  }

  async function unshallow() {
    await run('unshallow', () => gitApi.unshallowRepo(projectId.value, repo.value), async () => {
      await refreshRepoState()
    })
  }

  async function initRepo() {
    busy.value = 'init'
    error.value = ''
    notice.value = ''
    try {
      const data = await gitApi.initRepo(projectId.value)
      repo.value = ''
      await loadAll(projectId.value)
      notice.value = `已初始化 Git 仓库（${data.branch}）`
      return true
    } catch (err) {
      error.value = getErrorMessage(err)
      return false
    } finally {
      busy.value = ''
    }
  }

  return {
    projectId,
    repo,
    repos,
    summary,
    branches,
    remotes,
    commits,
    commitTotal,
    commitPage,
    hasMore,
    filters,
    changes,
    stagedChanges,
    unstagedChanges,
    gitignores,
    detail,
    detailOpen,
    detailLoading,
    diff,
    diffLoading,
    activePath,
    changeOpen,
    changePath,
    changeStaged,
    changePatch,
    changeBinary,
    changeLoading,
    loading,
    busy,
    error,
    notice,
    repoError,
    branchOptions,
    clearError,
    clearNotice,
    loadAll,
    pollRefresh,
    selectRepo,
    loadCommits,
    loadChanges,
    loadGitignores,
    loadDiff,
    setBranchFilter,
    setQuery,
    setAuthorFilter,
    setDateFilter,
    openCommit,
    closeCommit,
    openChange,
    closeChange,
    stage,
    unstage,
    discard,
    commit,
    saveGitignore,
    checkoutBranch,
    createBranch,
    deleteBranch,
    deleteRemoteBranch,
    fetchRemote,
    push,
    saveRemote,
    publishGitea,
    deleteRemote,
    activateRemote,
    testRemote,
    initRepo,
    unshallow,
  }
})
