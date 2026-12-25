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

export const useWorkspaceStore = defineStore('workspace', () => {
  const projects = ref<Project[]>([])
  const loading = ref(false)
  const importing = ref(false)
  const deleting = ref(false)
  const savingLogo = ref(false)
  const savingProject = ref(false)
  const error = ref('')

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
