import { ref } from 'vue'
import { defineStore } from 'pinia'
import { getErrorMessage } from '../api/client'
import {
  createProject as createProjectApi,
  deleteProject as deleteProjectApi,
  fetchProject,
  fetchProjects,
  importGitProject,
  importLocalProject,
  probeLocalProject,
  removeProjectLogo,
  updateProject as updateProjectApi,
  uploadProjectLogo,
} from '../api/projects'
import type { LocalImportProbe, ProjectUpdate } from '../api/projects'
import type { Project } from '../api/types'
import { SELF_PROJECT_ID, readLastProjectId, writeLastProjectId } from '../utils/lastProject'

export const useWorkspaceStore = defineStore('workspace', () => {
  const projects = ref<Project[]>([])
  const loading = ref(false)
  const importing = ref(false)
  const deleting = ref(false)
  const savingLogo = ref(false)
  const savingProject = ref(false)
  const error = ref('')

  /** 上次打开的项目 id（项目页退役后：默认项目与顶栏当前项目名都看它） */
  const lastProjectId = ref(readLastProjectId())
  /** 项目管理弹窗的开合（顶栏项目名、导航页「查看全部」共用） */
  const managerOpen = ref(false)

  function rememberProject(id: string) {
    if (!id) return
    lastProjectId.value = id
    writeLastProjectId(id)
  }

  function openProjectManager() {
    managerOpen.value = true
  }

  function closeProjectManager() {
    managerOpen.value = false
  }

  /**
   * 默认项目：优先用「上次打开的项目」，已不存在（或没记录）时回退到内置自举项目。
   * 返回可用作路由参数的 projectId。
   */
  async function ensureDefaultProject(): Promise<string> {
    if (!projects.value.length) await loadProjects()
    const remembered = lastProjectId.value
    if (projects.value.some((project) => project.id === remembered)) return remembered
    const self = projects.value.find((project) => project.source.type === 'self')
    const fallback = self?.id ?? SELF_PROJECT_ID
    rememberProject(fallback)
    return fallback
  }

  function projectById(id: string | null | undefined) {
    return id ? projects.value.find((project) => project.id === id) : undefined
  }

  function clearError() {
    error.value = ''
  }

  async function loadProjects() {
    loading.value = true
    error.value = ''

    try {
      projects.value = await fetchProjects()
    } catch (err) {
      error.value = getErrorMessage(err)
    } finally {
      loading.value = false
    }
  }

  async function ensureProject(id: string) {
    const cached = projectById(id)
    if (cached) return cached

    try {
      const project = await fetchProject(id)
      projects.value = [project, ...projects.value.filter((item) => item.id !== id)]
      return project
    } catch (err) {
      error.value = getErrorMessage(err)
      return null
    }
  }

  async function createProject(name: string) {
    importing.value = true
    error.value = ''

    try {
      const project = await createProjectApi(name)
      projects.value = [project, ...projects.value]
      return project
    } catch (err) {
      error.value = getErrorMessage(err)
      return null
    } finally {
      importing.value = false
    }
  }

  /** 探测本地目录（是否带自己的 .git 等）；失败时返回 null，不弹错误。 */
  async function probeLocal(path: string): Promise<LocalImportProbe | null> {
    try {
      return await probeLocalProject(path)
    } catch {
      return null
    }
  }

  async function importLocal(path: string, keepGit = true) {
    importing.value = true
    error.value = ''

    try {
      const project = await importLocalProject(path, keepGit)
      projects.value = [project, ...projects.value]
      return project
    } catch (err) {
      error.value = getErrorMessage(err)
      return null
    } finally {
      importing.value = false
    }
  }

  async function importGit(url: string, name?: string) {
    importing.value = true
    error.value = ''

    try {
      const project = await importGitProject(url, name)
      projects.value = [project, ...projects.value]
      return project
    } catch (err) {
      error.value = getErrorMessage(err)
      return null
    } finally {
      importing.value = false
    }
  }

  function replaceProject(project: Project) {
    projects.value = projects.value.map((item) => (item.id === project.id ? project : item))
  }

  async function updateProject(id: string, input: ProjectUpdate) {
    savingProject.value = true
    error.value = ''

    try {
      const project = await updateProjectApi(id, input)
      replaceProject(project)
      return project
    } catch (err) {
      error.value = getErrorMessage(err)
      return null
    } finally {
      savingProject.value = false
    }
  }

  async function uploadLogo(id: string, file: File) {
    savingLogo.value = true
    error.value = ''

    try {
      const project = await uploadProjectLogo(id, file)
      replaceProject(project)
      return project
    } catch (err) {
      error.value = getErrorMessage(err)
      return null
    } finally {
      savingLogo.value = false
    }
  }

  async function removeLogo(id: string) {
    savingLogo.value = true
    error.value = ''

    try {
      const project = await removeProjectLogo(id)
      replaceProject(project)
      return project
    } catch (err) {
      error.value = getErrorMessage(err)
      return null
    } finally {
      savingLogo.value = false
    }
  }

  async function deleteProject(id: string, deleteFiles = true) {
    deleting.value = true
    error.value = ''

    try {
      await deleteProjectApi(id, deleteFiles)
      projects.value = projects.value.filter((project) => project.id !== id)
      return true
    } catch (err) {
      error.value = getErrorMessage(err)
      return false
    } finally {
      deleting.value = false
    }
  }

  return {
    projects,
    loading,
    importing,
    deleting,
    savingLogo,
    savingProject,
    error,
    lastProjectId,
    managerOpen,
    rememberProject,
    openProjectManager,
    closeProjectManager,
    ensureDefaultProject,
    projectById,
    clearError,
    loadProjects,
    ensureProject,
    createProject,
    probeLocal,
    importLocal,
    importGit,
    uploadLogo,
    removeLogo,
    updateProject,
    deleteProject,
  }
})
