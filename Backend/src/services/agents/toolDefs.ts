/** Agent 工具定义与分类元信息。 */

import type { Dict } from './types.js'

export const TOOL_DEFS: Dict[] = [
  {
    type: 'function',
    function: {
      name: 'list_files',
      description:
        'List files and directories under a project-relative path. The requested directory itself is always listed in full (nothing is dropped by the line limit); deeper levels are expanded breadth-first within the budget. When has_more is true, call list_files again with a specific path to drill into the remaining directories.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Relative directory, default .' },
          depth: { type: 'integer', minimum: 1, maximum: 4 },
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_file',
      description:
        'Read a UTF-8 text file inside the workspace. Each call returns at most 200 lines or 24000 chars. Check has_more and continue with start_line from hint when needed.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string' },
          start_line: { type: 'integer', minimum: 1, description: '1-based first line, default 1' },
          end_line: { type: 'integer', minimum: 1, description: '1-based last line, optional' },
        },
        required: ['path'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'open_file',
      description:
        'Open a text file in the MonthDev code editor UI as the active tab (adding a tab if needed) and scroll to the given line. It does not return the file content: use read_file when you need to read. Call it when the user asks to open / show / jump to a file.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Project-relative file path' },
          start_line: {
            type: 'integer',
            minimum: 1,
            description: '1-based line to reveal; omit to just open the file',
          },
          end_line: {
            type: 'integer',
            minimum: 1,
            description: '1-based last line to select together with start_line, optional',
          },
        },
        required: ['path'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'search_code',
      description:
        'Search text files with a regular expression. Returns matches with file path, line number and text, plus total match count. Use context to also get the surrounding lines in reading order (one window per match) so you can often skip a follow-up read_file. When has_more is true, call again with offset=next_offset to read the rest.',
      parameters: {
        type: 'object',
        properties: {
          pattern: { type: 'string' },
          path: { type: 'string', description: 'Relative directory or file, default .' },
          glob: { type: 'string', description: 'Optional file glob such as *.ts' },
          context: {
            type: 'integer',
            minimum: 0,
            maximum: 5,
            description: 'Lines of context before and after each match, default 0',
          },
          offset: {
            type: 'integer',
            minimum: 0,
            description: 'Match index to start from (default 0); use next_offset to page through truncated results',
          },
        },
        required: ['pattern'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'write_file',
      description: 'Create or overwrite a text file, returning a diff.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string' },
          content: { type: 'string' },
        },
        required: ['path', 'content'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'apply_patch',
      description:
        'Replace unique occurrences of old_text with new_text in a file. Either pass old_text/new_text for a single edit, or edits:[{old_text,new_text}] to apply up to 20 edits in one call (all-or-nothing). With edits, each old_text is matched against the text left by the previous edits, so keep the edits disjoint: merge overlapping changes in the same region into one edit, or split them into separate calls. Keep each old_text short and unique. The result includes a diff preview of what changed.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string' },
          old_text: {
            type: 'string',
            description: 'Exact text to replace; must match the file content exactly and occur only once',
          },
          new_text: { type: 'string', description: 'Replacement text' },
          edits: {
            type: 'array',
            maxItems: 20,
            description:
              'Multiple edits applied in order inside one call; use instead of old_text/new_text. Each old_text matches the content left by the previous edits, so edits must not overlap each other (merge overlapping ones into a single edit).',
            items: {
              type: 'object',
              properties: {
                old_text: { type: 'string' },
                new_text: { type: 'string' },
              },
              required: ['old_text', 'new_text'],
            },
          },
        },
        required: ['path'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'delete_file',
      description: 'Delete a single file inside the workspace.',
      parameters: {
        type: 'object',
        properties: { path: { type: 'string' } },
        required: ['path'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'create_project_script',
      description:
        'Add a script entry to the project control panel (the 脚本 card). kind=file references a local script file inside the project (give path, e.g. scripts/start.ps1); kind=custom stores an inline command (give command, e.g. npm run dev). Entries are stored in .monthdev/scripts.json and can be run from the control panel. For kind=file the script file must already exist, so create it first with write_file when it is missing. Returns the created script and the full script list.',
      parameters: {
        type: 'object',
        properties: {
          name: {
            type: 'string',
            description: 'Display name shown in the control panel, e.g. 启动前端',
          },
          kind: {
            type: 'string',
            enum: ['file', 'custom'],
            description: "'file' = local script file inside the project, 'custom' = inline command",
          },
          path: {
            type: 'string',
            description: "Project-relative script file path, required when kind='file', e.g. scripts/start.ps1",
          },
          command: {
            type: 'string',
            description: "Command line, required when kind='custom', e.g. npm run dev",
          },
        },
        required: ['name', 'kind'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'run_command',
      description:
        'Run a one-shot shell command and capture stdout/stderr (decoded as UTF-8, with GBK fallback). On Windows the shell is Windows PowerShell 5.1: it has no `&&` or `||`, so separate statements with `;` or `if ($?) { ... }`; check native exit codes with $LASTEXITCODE. Do not use it for services or interactive programs.',
      parameters: {
        type: 'object',
        properties: {
          command: { type: 'string' },
          cwd: { type: 'string', description: 'Relative working directory' },
          timeout: { type: 'integer', minimum: 1, maximum: 600 },
        },
        required: ['command'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'create_terminal',
      description:
        'Create a persistent Agent terminal (real PTY shell) in this project. The terminal is visible to the user in the terminal list and can be reused across commands. Use it for builds, dev servers, tests or step-by-step debugging. The agent decides how many terminals to open and when to close them.',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'Terminal title, e.g. 构建前端 or 调试后端' },
          cwd: { type: 'string', description: 'Relative working directory inside the project, default .' },
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'run_in_terminal',
      description:
        'Write a command into an existing Agent terminal and wait for its output. Check the returned awaiting_input field: if true, the program is waiting for interactive input (e.g. npm create vue prompts), do NOT call run_in_terminal again; use read_terminal to view the prompt and send_terminal_input to answer keys or text. If timed_out or still_running is true, the command is still running in that terminal (long build, resident service): the wait is over without killing it, keep using read_terminal to check progress, and do NOT write another command into the same terminal - create a new terminal instead. For a resident / long-running command - one that starts up and keeps running instead of exiting on its own (decide from the actual command and the project code, not from a fixed list of tools/languages) - pass background: true so it returns right after writing instead of waiting for the command to finish; then poll its progress with read_terminal or the log file it writes.',
      parameters: {
        type: 'object',
        properties: {
          session_id: { type: 'string', description: 'Terminal session id returned by create_terminal or list_terminals' },
          command: { type: 'string', description: 'Full command to write into the terminal' },
          wait_seconds: {
            type: 'integer',
            minimum: 1,
            maximum: 30,
            description: 'Maximum seconds to wait for output, default 5',
          },
          background: {
            type: 'boolean',
            description:
              'Write the command and return right away without waiting for it to exit. Use for a resident / long-running command - one that keeps running instead of exiting on its own (judge from the actual command and the project code, not from a fixed list of tools/languages): it is expected to keep running, so never wait for it to finish. The command stays in that terminal; poll its progress with read_terminal or the log file it writes, and create a new terminal for other commands.',
          },
        },
        required: ['session_id', 'command'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'send_terminal_input',
      description:
        'Send keys or text to an Agent terminal that is waiting for interactive input (run_in_terminal/read_terminal returned awaiting_input: true). Use for CLI prompts and selection lists, e.g. keys ["my-app","enter"] or ["down","space","enter"]. Key names: enter, up, down, left, right, space, tab, escape, backspace, ctrl+c; other strings are sent as literal text. Send ctrl+c to abort a stuck interactive program.',
      parameters: {
        type: 'object',
        properties: {
          session_id: { type: 'string', description: 'Terminal session id' },
          keys: {
            type: 'array',
            items: { type: 'string' },
            description: 'Ordered key names or text fragments, e.g. ["down","down","enter"] or ["y","enter"]',
          },
          wait_seconds: {
            type: 'integer',
            minimum: 1,
            maximum: 30,
            description: 'Maximum seconds to wait for output, default 5',
          },
        },
        required: ['session_id', 'keys'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_terminal',
      description: 'Read recent output lines from an Agent terminal session, including whether it is awaiting_input.',
      parameters: {
        type: 'object',
        properties: {
          session_id: { type: 'string', description: 'Terminal session id' },
          lines: { type: 'integer', minimum: 10, maximum: 200, description: 'Number of recent lines, default 60' },
        },
        required: ['session_id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_terminals',
      description: 'List terminal sessions in this project with id, title, owner and state.',
      parameters: { type: 'object', properties: {}, required: [] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'close_terminal',
      description: 'Close an Agent terminal that is no longer needed.',
      parameters: {
        type: 'object',
        properties: {
          session_id: { type: 'string', description: 'Terminal session id' },
        },
        required: ['session_id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'ask_user',
      description:
        'Ask the user clarifying questions with selectable options and wait for their answers. Use when requirements are ambiguous or there are multiple reasonable approaches (e.g. framework, database, naming, scope). Each question has a type: single (default, pick one option), multi (pick multiple options at once), or plan (large free-form text box for the user to describe a plan, requirements or ideas; options are not needed). Users may also type a custom answer for single/multi, and may skip any or all questions and submit, in which case selected will be empty: treat unanswered questions as no preference and proceed with a reasonable default. Do not use for things you can determine by reading the codebase.',
      parameters: {
        type: 'object',
        properties: {
          questions: {
            type: 'array',
            minItems: 1,
            maxItems: 4,
            description: 'Questions to ask, 1-4 items',
            items: {
              type: 'object',
              properties: {
                question: { type: 'string', description: 'The complete question to ask' },
                header: {
                  type: 'string',
                  description: 'Short label shown as a chip, max 12 chars, e.g. 数据库',
                },
                type: {
                  type: 'string',
                  enum: ['single', 'multi', 'plan'],
                  description:
                    'Question type: single = pick one option (default); multi = pick multiple options (use for "choose all that apply", required features, etc.); plan = large free-form text box, no options, use when asking the user to describe a plan, requirements or ideas freely',
                },
                options: {
                  type: 'array',
                  maxItems: 4,
                  description:
                    'Selectable options for single/multi questions, 2-4 recommended; omit for plan questions. Single questions MUST mark exactly one option as recommended (recommended: true) — it is the default choice so the user can decide fast, and the backend always moves it to the first position and shows “（推荐）” after its label; if none is marked the first option becomes the recommended one. Users can still type a custom answer for single/multi',
                  items: {
                    type: 'object',
                    properties: {
                      label: { type: 'string', description: 'Option label, 1-5 words' },
                      description: { type: 'string', description: 'Short explanation of the option' },
                      recommended: {
                        type: 'boolean',
                        description:
                          'Single questions only: mark the option you recommend (exactly one per single question, shown first with “（推荐）”)',
                      },
                    },
                    required: ['label'],
                  },
                },
              },
              required: ['question'],
            },
          },
        },
        required: ['questions'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'git_status',
      description: 'Show git status --short for the workspace.',
      parameters: { type: 'object', properties: {}, required: [] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'git_diff',
      description: 'Show git diff, optionally limited to one path.',
      parameters: {
        type: 'object',
        properties: { path: { type: 'string' } },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'git_log',
      description:
        'Show the current branch, its upstream, ahead/behind counts and the most recent commits. Use it before deciding whether to commit or push.',
      parameters: {
        type: 'object',
        properties: {
          limit: { type: 'integer', minimum: 1, maximum: 30, description: 'How many commits to list, default 10' },
          path: { type: 'string', description: 'Optional path to limit the history to' },
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'git_commit',
      description:
        'Stage the current changes and commit them. The message is passed to git through a temporary file (git commit -F), so multi-line messages with Chinese text and quotes need no shell escaping. Returns the new commit hash and the staged files.',
      parameters: {
        type: 'object',
        properties: {
          message: { type: 'string', description: 'Full commit message; first line is the subject' },
          paths: {
            type: 'array',
            maxItems: 50,
            description: 'Project-relative paths to stage; omit to stage everything (git add -A)',
            items: { type: 'string' },
          },
        },
        required: ['message'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'git_push',
      description:
        'Push the current branch to a remote. Defaults to the branch\'s upstream remote/branch; use force only after the user explicitly confirms a history rewrite (it uses --force-with-lease).',
      parameters: {
        type: 'object',
        properties: {
          remote: { type: 'string', description: 'Remote name, default the branch upstream remote' },
          branch: { type: 'string', description: 'Branch name, default the current branch' },
          set_upstream: { type: 'boolean', description: 'Also set the upstream (-u) when pushing, default true when no upstream exists' },
          force: { type: 'boolean', description: 'Use --force-with-lease, default false' },
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'search_runs',
      description: 'Search previous agent run summaries in this project.',
      parameters: {
        type: 'object',
        properties: { query: { type: 'string' } },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'update_acceptance',
      description: 'Mark one acceptance item done or undone (index starts at 1).',
      parameters: {
        type: 'object',
        properties: {
          index: { type: 'integer', minimum: 1 },
          done: { type: 'boolean' },
        },
        required: ['index', 'done'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'record_decision',
      description: 'Record a durable project decision for future runs.',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          content: { type: 'string' },
        },
        required: ['title', 'content'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'self_check',
      description:
        'Validate changes to MonthDev itself (the built-in self-hosted project): backend typecheck, isolated build, boot the changed backend as an isolated shadow instance on a temporary port and data dir and smoke-test /api/health, /api/projects and /api/agents, then build the frontend. scope=typecheck runs only the backend and frontend type checks (a fast regression pass), backend/frontend narrow the full pipeline to one side, all is the default. Optional checks: project-relative probe script paths run with node against the live shadow instance (env MD_BASE_URL, MD_PROJECT_ROOT, MD_BACKEND_DIR, MD_DIST_DIR); a non-zero exit code fails the check — use them to assert the changed logic, not just that the server boots. Use after editing this project, especially after Backend changes. It does not restart the running instance and may take 1-3 minutes.',
      parameters: {
        type: 'object',
        properties: {
          scope: {
            type: 'string',
            enum: ['all', 'backend', 'frontend', 'typecheck'],
            description:
              'Which checks to run, default all; typecheck only runs backend + frontend type checks; backend skips the frontend build',
          },
          checks: {
            type: 'array',
            maxItems: 8,
            description:
              'Optional project-relative .mjs/.js probe scripts run with node after the shadow instance is healthy; exit code 0 = pass. Env: MD_BASE_URL (shadow instance), MD_PROJECT_ROOT, MD_BACKEND_DIR, MD_DIST_DIR (isolated build output)',
            items: { type: 'string' },
          },
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'restart_backend',
      description:
        'Rebuild and restart the running MonthDev backend (self-hosted supervised mode only, i.e. started by start-self.bat). The restart is always queued: it fires by itself once this very turn has finished, so your reply is NOT cut off; therefore right after calling it, write your conclusion and end the turn without any further tool calls. Once the backend is back up it automatically sends `resume_prompt` back to you in the same session so you can continue. Call it right after self_check passes for Backend changes instead of asking the user to restart manually. Only call it when Backend/src actually changed in this turn (or holds uncommitted changes): for read-only work or when merely reviewing already-committed code, self_check alone is enough - an unneeded restart rebuilds Backend/dist and interrupts running turns and Agent terminals. Do not call it twice for the same change. Other agents (other chat sessions, terminal AI, task agents, in any project) get at most a 15s grace period and never block the restart forever; your resume_prompt is stored either way, and several sessions asking for a restart are all resumed after the restart.',
      parameters: {
        type: 'object',
        properties: {
          resume_prompt: {
            type: 'string',
            description:
              'Message automatically sent back to you after the restart, e.g. what to verify or do next. Defaults to continuing the interrupted work.',
          },
          wait_for_others: {
            type: 'boolean',
            description:
              'Whether to still give other running agents the 15s grace period (default true). Set false to restart as soon as this turn ends, without waiting for anyone else.',
          },
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'web_search',
      description:
        'Search the public web (Bing + 360 HTML results, no API key needed) and return a merged, de-duplicated list of title, url, snippet, plus published_at (YYYY-MM-DD when it can be extracted) and engines (which search engines returned it). Filler words in the query (latest/how to/tutorial...) are stripped automatically and merged back in, so keep the query short and concrete. Use include_domains/exclude_domains when you already know where the answer lives instead of padding the query. Prefer judging by the snippets first, and only call web_fetch when a page really needs to be read.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Search keywords' },
          count: {
            type: 'integer',
            minimum: 1,
            maximum: 10,
            description: 'How many results to return, default 5',
          },
          include_domains: {
            type: 'array',
            items: { type: 'string' },
            maxItems: 8,
            description:
              'Only return results from these domains (subdomains included), e.g. ["example.com", "docs.example.org"]. Use this when you know which site holds the answer.',
          },
          exclude_domains: {
            type: 'array',
            items: { type: 'string' },
            maxItems: 8,
            description: 'Drop results from these domains (subdomains included), e.g. ["spam-example.com"].',
          },
          time_range: {
            type: 'string',
            enum: ['day', 'month', 'year'],
            description:
              'Only keep results published within this window, for time-sensitive queries. Results whose publish date cannot be determined are kept.',
          },
          engines: {
            type: 'array',
            items: { type: 'string', enum: ['bing', 'so'] },
            description: 'Restrict the search to specific engines (default: all).',
          },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'web_fetch',
      description:
        'Fetch a public http(s) URL and return its main readable text (boilerplate such as nav/footer/scripts removed). Use after web_search to read a specific page. The response contains total_chars and next_offset: when next_offset is not null there is more content, pass it as offset to keep reading instead of fetching the same page again.',
      parameters: {
        type: 'object',
        properties: {
          url: { type: 'string', description: 'Absolute http(s) URL' },
          max_chars: {
            type: 'integer',
            minimum: 500,
            maximum: 40000,
            description: 'Maximum characters returned, default 8000',
          },
          offset: {
            type: 'integer',
            minimum: 0,
            description: 'Character offset to start reading from, default 0; use the previous next_offset to continue',
          },
        },
        required: ['url'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'apitest_list_collections',
      description:
        'List the interface-test collections of the current project (stored in .monthdev/api-tests). Returns name, request_count and updated_at for each collection.',
      parameters: { type: 'object', properties: {}, required: [] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'apitest_get_collection',
      description:
        'Read one interface-test collection: variables, auth, verify_tls, setup and the full request list (with each request id, protocol, method, path, headers, body and assertions).',
      parameters: {
        type: 'object',
        properties: { collection: { type: 'string', description: 'Collection name' } },
        required: ['collection'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'apitest_create_collection',
      description:
        'Create a new interface-test collection with one starter HTTP request. Returns the created collection (name may get a numeric suffix when a collection with the same name already exists).',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Collection name, e.g. 用户中心接口' },
        },
        required: ['name'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'apitest_save_collection',
      description:
        'Update collection-level settings of an interface-test collection: variables, auth, verify_tls, setup (login pre-request) or name (rename). Only the fields passed are changed.',
      parameters: {
        type: 'object',
        properties: {
          collection: { type: 'string', description: 'Collection name' },
          name: { type: 'string', description: 'New collection name (rename)' },
          variables: {
            type: 'object',
            description: 'Variable map, e.g. {"baseUrl":"http://127.0.0.1:8000"}',
            additionalProperties: { type: 'string' },
          },
          auth: {
            type: 'object',
            description:
              'Auth config: {type: none|basic|bearer|apiKey, username?, password?, token?, name?, value?, in?, }',
          },
          verify_tls: { type: 'boolean', description: 'Verify TLS certificates, default true' },
          setup: {
            type: 'object',
            description:
              'Login pre-request: {request: {method, path, headers, body}, extract: {变量名: "$.data.token"}}. Pass null to remove it.',
          },
        },
        required: ['collection'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'apitest_save_request',
      description:
        'Create or update a request inside a collection. Omit request_id to append a new request (returns its new id). Pass request_id to patch an existing request: only the fields you send are changed. Supports http (method/path/headers/query/body/assertions/timeout) and ws/sse (steps/max_duration/subprotocol).',
      parameters: {
        type: 'object',
        properties: {
          collection: { type: 'string', description: 'Collection name' },
          request_id: {
            type: 'string',
            description: 'Existing request id to update; omit to create a new request',
          },
          name: { type: 'string', description: 'Request name' },
          protocol: { type: 'string', enum: ['http', 'ws', 'sse'] },
          method: { type: 'string', description: 'HTTP method, e.g. GET / POST' },
          path: {
            type: 'string',
            description: 'URL or path, may use variables like {{baseUrl}}/users',
          },
          headers: { type: 'object', additionalProperties: { type: 'string' } },
          query: { type: 'object', additionalProperties: { type: 'string' } },
          body: {
            type: 'object',
            description: 'Request body: {type: none|json|raw, content: "..."}',
          },
          examples: {
            type: 'array',
            description:
              'Saved request-body examples (测试样例) of this request: [{id?, name, type: json|raw, content}]. Pass the full list to replace it; same name overwrites that example, so read the current list with apitest_get_collection first and keep the entries you want to retain.',
            items: { type: 'object' },
          },
          auth: {
            type: 'object',
            description: 'Per-request auth config, or null to inherit the collection auth',
          },
          assertions: {
            type: 'array',
            description:
              'Assertions: [{type: status|json|body|header|time, op: eq|ne|exists|contains|gt|lt, path?, name?, value?}]',
            items: { type: 'object' },
          },
          steps: {
            type: 'array',
            description: 'ws/sse steps: [{type: send|expect, text?, timeout?, event?, json?, op?, value?}]',
            items: { type: 'object' },
          },
          subprotocol: { type: 'string', description: 'WebSocket subprotocol' },
          max_duration: { type: 'integer', description: 'ws/sse session max duration in ms' },
          timeout: { type: 'integer', description: 'HTTP timeout in seconds' },
        },
        required: ['collection'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'apitest_delete_request',
      description: 'Delete one request from a collection by its request id.',
      parameters: {
        type: 'object',
        properties: {
          collection: { type: 'string' },
          request_id: { type: 'string' },
        },
        required: ['collection', 'request_id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'apitest_send_request',
      description:
        'Send one stored HTTP request of a collection and return status, elapsed_ms, size, response headers, response body (truncated) and assertion results. Use it to verify a single endpoint.',
      parameters: {
        type: 'object',
        properties: {
          collection: { type: 'string', description: 'Collection name' },
          request_id: { type: 'string', description: 'Request id inside the collection' },
          example: {
            type: 'string',
            description:
              'Name (or id) of a saved request-body example of this request: send with that example body instead of the stored one, without modifying the saved request.',
          },
          variables: {
            type: 'object',
            description: 'Extra variables overriding collection variables for this call',
            additionalProperties: { type: 'string' },
          },
        },
        required: ['collection', 'request_id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'apitest_run_collection',
      description:
        'Run every HTTP request of a collection (including the login pre-request) and return the run summary (total/passed/failed/skipped/duration_ms) with per-request results. The run is also stored in the run history.',
      parameters: {
        type: 'object',
        properties: {
          collection: { type: 'string', description: 'Collection name' },
        },
        required: ['collection'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'todo_write',
      description:
        'Maintain a concise task checklist for multi-step work (3+ steps). Pass todos to replace the whole list, or update/append/remove to edit the existing list incrementally (no need to resend the full list every time; indexes are 1-based). Keep at most one item in_progress. Mark items completed immediately as you finish them. Use for planning and progress, not for trivial single-step tasks.',
      parameters: {
        type: 'object',
        properties: {
          todos: {
            type: 'array',
            minItems: 1,
            maxItems: 20,
            description: 'Complete checklist; replaces the previous list',
            items: {
              type: 'object',
              properties: {
                text: { type: 'string', description: 'Short task description' },
                status: {
                  type: 'string',
                  enum: ['pending', 'in_progress', 'completed'],
                },
              },
              required: ['text', 'status'],
            },
          },
          update: {
            type: 'array',
            description: 'Incremental edits of existing items (1-based index)',
            items: {
              type: 'object',
              properties: {
                index: { type: 'integer', minimum: 1, description: '1-based item index' },
                status: {
                  type: 'string',
                  enum: ['pending', 'in_progress', 'completed'],
                  description: 'New status',
                },
                text: { type: 'string', description: 'Replacement text, optional' },
              },
              required: ['index'],
            },
          },
          append: {
            type: 'array',
            items: { type: 'string' },
            description: 'New pending items to add at the end',
          },
          remove: {
            type: 'array',
            items: { type: 'integer', minimum: 1 },
            description: '1-based indexes of items to remove',
          },
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'finish',
      description: 'Finish the run with a handoff summary and next steps.',
      parameters: {
        type: 'object',
        properties: {
          summary: { type: 'string' },
          verification: { type: 'string' },
          next_steps: { type: 'string' },
          open_questions: { type: 'array', items: { type: 'string' } },
        },
        required: ['summary'],
      },
    },
  },
]

export const TOOL_META: Record<string, [string, string]> = {
  list_files: ['read', '列出文件'],
  read_file: ['read', '读取文件'],
  open_file: ['read', '打开文件'],
  search_code: ['search', '搜索代码'],
  write_file: ['write', '写入文件'],
  apply_patch: ['write', '修改文件'],
  delete_file: ['delete', '删除文件'],
  create_project_script: ['write', '创建脚本'],
  run_command: ['command', '执行命令'],
  create_terminal: ['command', '创建终端'],
  run_in_terminal: ['command', '终端执行'],
  send_terminal_input: ['command', '终端输入'],
  read_terminal: ['command', '读取终端'],
  list_terminals: ['read', '终端列表'],
  close_terminal: ['command', '关闭终端'],
  ask_user: ['question', '询问用户'],
  git_status: ['command', 'Git 状态'],
  git_diff: ['command', 'Git 差异'],
  git_log: ['read', 'Git 历史'],
  git_commit: ['command', 'Git 提交'],
  git_push: ['command', 'Git 推送'],
  search_runs: ['search', '搜索历史运行'],
  update_acceptance: ['test', '更新验收项'],
  record_decision: ['read', '记录决策'],
  self_check: ['test', '自举校验'],
  restart_backend: ['command', '重启后端'],
  apitest_list_collections: ['apitest', '列出测试集合'],
  apitest_get_collection: ['apitest', '读取测试集合'],
  apitest_create_collection: ['apitest', '新建测试集合'],
  apitest_save_collection: ['apitest', '修改测试集合'],
  apitest_save_request: ['apitest', '保存接口请求'],
  apitest_delete_request: ['apitest', '删除接口请求'],
  apitest_send_request: ['apitest', '发送接口请求'],
  apitest_run_collection: ['apitest', '运行测试集合'],
  web_search: ['search', '联网搜索'],
  web_fetch: ['read', '抓取网页'],
  todo_write: ['plan', '更新任务清单'],
  finish: ['test', '完成任务'],
}
