export interface Project {
  id: string
  name: string
  description: string
  source: {
    type: 'local' | 'git' | 'empty' | 'self'
    value: string
  }
  language: string
  files: number
  logo_url: string
  created_at: string
  updated_at: string
}
