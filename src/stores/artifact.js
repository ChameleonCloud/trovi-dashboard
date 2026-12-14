import { defineStore } from 'pinia'
import axios from 'axios'
import { marked } from 'marked'
import DOMPurify from 'dompurify'
import { useAuthStore } from '@/stores/auth'
import { Notify } from 'quasar'
import { parseDoi, parseGithubUrn, parseUrn } from '@/util'

function processArtifact(store, artifact) {
  /**
   * Generate computed properties for an artifact
   */
  artifact.computed = {}
  artifact.computed.latestVersion = artifact.versions.reduce(
    (latest, version) =>
      new Date(version.created_at) > new Date(latest.created_at) ? version : latest,
    artifact.versions[0],
  )
  artifact.computed.nonLatestVersions = artifact.versions.filter(
    (version) => version.created_at !== artifact.computed.latestVersion.created_at,
  )
  // Latest month/year the artifact had a version at, or updated at if no versions
  artifact.computed.latestMonth =
    artifact.computed.latestVersion?.created_at?.split('-')[1] ??
    artifact.updated_at?.split('-')[1] ??
    ''
  artifact.computed.latestYear =
    artifact.computed.latestVersion?.created_at?.split('-')[0] ??
    artifact.updated_at?.split('-')[0] ??
    ''
  artifact.computed.authorString =
    artifact.authors.length > 0
      ? artifact.authors.map((a) => a.full_name).join(', ')
      : parseUrn(artifact.owner_urn)['username']
  artifact.computed.summedMetrics = artifact.metrics
    ? { ...artifact.metrics }
    : artifact.versions.reduce(
        (acc, version) => {
          acc.access_count += version.metrics.access_count
          acc.unique_access_count += version.metrics.unique_access_count
          acc.unique_cell_execution_count += version.metrics.unique_cell_execution_count
          acc.verified_count += version.metrics.verified_count
          acc.verify_failed_count += version.metrics.verify_failed_count
          return acc
        },
        {
          access_count: 0,
          unique_access_count: 0,
          unique_cell_execution_count: 0,
          verified_count: 0,
          verify_failed_count: 0,
        },
      )
  artifact.computed.long_description_markup = DOMPurify.sanitize(
    marked(artifact.long_description ? artifact.long_description : ''),
  )
  artifact.computed.get_chameleon_launch_url = function (version_slug, sharing_key, setup) {
    const params = new URLSearchParams()
    if (sharing_key) {
      params.append('s', sharing_key)
    }
    // Which launch option, by its index among the version's setups
    if (setup !== undefined) {
      params.append('setup', setup)
    }

    const version = artifact.versions.find((v) => v.slug === version_slug)
    if (version && version.environment_setup) {
      const setup = Array.isArray(version.environment_setup) ? version.environment_setup : []
      const sourceCodeSetup = setup.find(
        (e) => e.type === 'source_code' && e.arguments && e.arguments.repo_url,
      )
      if (sourceCodeSetup) {
        params.append('repo_url', sourceCodeSetup.arguments.repo_url)
      }
    }

    const paramString = params.toString()
    const queryString = paramString ? `?${paramString}` : ''

    return `${
      import.meta.env.VITE_CHAMELEON_PORTAL_URL
    }/experiment/share/${artifact.uuid}/version/${version_slug}/launch${queryString}`
  }
  artifact.computed.get_chameleon_download_url = function (version_slug, sharing_key) {
    const params = new URLSearchParams()
    if (sharing_key) {
      params.append('s', sharing_key)
    }
    const paramString = params.toString()
    const queryString = paramString ? `?${paramString}` : ''
    return `${
      import.meta.env.VITE_CHAMELEON_PORTAL_URL
    }/experiment/share/${artifact.uuid}/version/${version_slug}/download${queryString}`
  }
  artifact.computed.get_chameleon_daypass_url = function () {
    return `${import.meta.env.VITE_CHAMELEON_PORTAL_URL}/experiment/share/${artifact.uuid}/share`
  }
  artifact.computed.get_chameleon_request_daypass_url = function () {
    return `${import.meta.env.VITE_CHAMELEON_PORTAL_URL}/experiment/share/${artifact.uuid}/request`
  }

  const byRelation = (links, relation) => links.filter((link) => link.relation === relation)
  artifact.computed.collection = byRelation(artifact.linked_artifacts, 'collection')
  artifact.computed.collectedIn = byRelation(artifact.linked_from, 'collection')
  artifact.computed.basedOn = byRelation(artifact.linked_artifacts, 'based_on')
  artifact.computed.basedOnThis = byRelation(artifact.linked_from, 'based_on')

  let v = artifact.versions.find((version) => {
    return version.contents.urn.includes('github.com')
  })
  artifact.computed.github_url = undefined
  const regex = /github\.com[:/]([^/]+\/[^/]+?)(?:\.git)?(?:@(.+))?$/i
  const match = v?.contents.urn.match(regex)

  if (match) {
    const repo = match[1].replace(/\.git$/, '')
    artifact.computed.github_url = `https://github.com/${repo}`
    artifact.computed.github_repo = repo
    artifact.computed.git_ref = match[2] || null // will be the hash/tag/branch if present
  }

  if (store.processed_badges.artifact_badges[artifact.uuid]) {
    artifact.badges = Array.from(store.processed_badges.artifact_badges[artifact.uuid]).map(
      (ab) => store.processed_badges.badges[ab],
    )
  } else {
    artifact.badges = []
  }

  artifact.computed.isOwnedByUser = function () {
    // user info may change between when this was loaded & used
    return artifact.owner_urn === store.authStore.userInfo?.userUrn
  }
  artifact.computed.canEdit = function () {
    let userUrn = store.authStore.userInfo?.userUrn
    return (
      artifact.computed.isOwnedByUser() ||
      artifact.roles.some(
        (role) =>
          role.user === userUrn && (role.role === 'collaborator' || role.role === 'administrator'),
      )
    )
  }
  artifact.computed.canEditRoles = function () {
    let userUrn = store.authStore.userInfo?.userUrn
    return (
      artifact.computed.isOwnedByUser() ||
      artifact.roles.some((role) => role.user === userUrn && role.role === 'administrator')
    )
  }

  artifact.computed.hasDoi = false
  artifact.versions.forEach((v, i) => {
    v.computed = {}
    if (v.contents.urn.startsWith('urn:trovi:contents:zenodo:')) {
      v.computed.doi = parseDoi(v.contents.urn)
      v.computed.doi_url = `https://doi.org/${v.computed.doi}`
      artifact.computed.hasDoi = true
    }
    if (v.contents.urn.includes('git')) {
      v.computed.is_git = true
    }
    const github = parseGithubUrn(v.contents.urn)
    const prev = parseGithubUrn(artifact.versions[i + 1]?.contents.urn)
    if (
      github &&
      prev &&
      github.ref !== prev.ref &&
      github.repo.toLowerCase() === prev.repo.toLowerCase()
    ) {
      v.computed.github_compare_url = `https://github.com/${github.repo}/compare/${prev.ref}...${github.ref}`
    }
  })

  return artifact
}

function errObjToMessage(errObj) {
  let messages = []
  if (Array.isArray(errObj)) {
    errObj.forEach((error) => {
      messages.push(error)
    })
  } else if (errObj.detail) {
    messages.push(errObj.detail)
  } else {
    for (const [field, errors] of Object.entries(errObj)) {
      if (Array.isArray(errors)) {
        errors.forEach((error) => {
          if (typeof error === 'string') {
            messages.push(`${field.replace(/_/g, ' ')}: ${error}`)
          } else if (typeof error === 'object') {
            for (const [nestedField, nestedErrors] of Object.entries(error)) {
              if (typeof nestedErrors === 'string') {
                messages.push(`${field} (${nestedField}): ${nestedErrors}`)
                continue
              } else {
                nestedErrors.forEach((nestedError) => {
                  messages.push(`${field} (${nestedField}): ${nestedError}`)
                })
              }
            }
          }
        })
      }
    }
  }
  return messages.join('\n')
}

async function sendCommentRequest(store, method, url, data) {
  await store.authStore.requireLogin()
  const token = await store.authStore.getTroviToken()
  if (!token) return false
  try {
    const sharing_key = new URLSearchParams(window.location.search).get('sharing_key')
    await axios({ method, url, data, params: { access_token: token, sharing_key } })
    return true
  } catch (error) {
    console.error(error)
    const detail = error.response ? errObjToMessage(error.response.data) : ''
    Notify.create({ type: 'negative', message: `Error ${error.message}\n${detail}` })
    return false
  }
}

let _fetchGeneration = 0

export const useArtifactsStore = defineStore('artifacts', {
  state: () => ({
    artifacts: [],
    artifactDetails: {},
    loading: false,
    badges_loaded: false,
    processed_badges: {
      badges: {},
      artifact_badges: {},
    },
    tags: [],
    authStore: useAuthStore(),
  }),
  actions: {
    async fetchBadges() {
      if (this.badges_loaded) {
        return
      }
      try {
        const badge_data = await axios.get(
          `${import.meta.env.VITE_CHAMELEON_PORTAL_URL}/experiment/share/api/badges`,
        )
        badge_data.data.badges.forEach((badge) => {
          this.processed_badges.badges[badge.name] = badge
        })

        // rename chameleon to chameleon supported
        this.processed_badges.badges['chameleon'].name = 'chameleon supported'

        badge_data.data.artifact_badges.forEach((artifact_badge) => {
          if (!this.processed_badges.artifact_badges[artifact_badge.artifact_uuid]) {
            this.processed_badges.artifact_badges[artifact_badge.artifact_uuid] = new Set()
          }
          this.processed_badges.artifact_badges[artifact_badge.artifact_uuid].add(
            artifact_badge.badge,
          )
        })
        this.badges_loaded = true
      } catch (error) {
        console.error('Failed to load badges:', error)
      }
    },
    async fetchAllArtifacts(queryParams = {}) {
      const { q = '', sortBy = '', tags = [] } = queryParams

      const myGeneration = ++_fetchGeneration

      this.loading = true
      let after = null

      const [token] = await Promise.all([this.authStore.getTroviToken(), this.fetchBadges()])
      let tokenParam = token ? `?access_token=${token}` : ''

      this.artifacts = []
      this.artifactDetails = {}

      do {
        try {
          const params = { after, limit: after ? 200 : 50 }
          if (q) params.q = q
          if (sortBy) params.sort_by = sortBy
          if (tags && tags.length > 0) {
            params.tag = tags
          }

          const response = await axios.get(`/artifacts/${tokenParam}`, { params })

          // If a newer fetch started while waiting for this response, bail out
          if (myGeneration !== _fetchGeneration) break

          // Append the new artifacts to the store
          // After includes first artifact, so ignore it if set
          let newArtifacts = response.data.artifacts.slice(after ? 1 : 0)
          this.artifacts.push(...newArtifacts)
          newArtifacts.forEach((artifact) => {
            this.artifactDetails[artifact.uuid] = processArtifact(this, artifact)
          })

          // Unblock the UI after the first page; remaining pages load in the background
          this.loading = false

          // Update the `after` parameter for the next call
          after =
            response.data.next.after && newArtifacts.length > 0
              ? newArtifacts[newArtifacts.length - 1].uuid
              : null
        } catch (error) {
          this.loading = false
          console.error('Failed to load artifacts:', error)
          break
        }
      } while (after !== null && myGeneration === _fetchGeneration)
    },
    async fetchArtifactById(uuid, sharing_key) {
      const [token] = await Promise.all([this.authStore.getTroviToken(), this.fetchBadges()])
      let tokenParam = token ? `access_token=${token}` : ''
      // Check if the artifact is already in the cache
      if (!this.artifactDetails[uuid]) {
        const response = await axios.get(
          `/artifacts/${uuid}/?${tokenParam}&sharing_key=${sharing_key}`,
        )
        if (response.status != 200) {
          Notify.create({
            type: 'negative',
            message: `Error fetching artifact: ${response.status}`,
          })
        } else {
          this.artifactDetails[uuid] = processArtifact(this, response.data)
        }
      }
      return this.artifactDetails[uuid]
    },
    // The version's file listing and AI-written description. Its status is
    // "pending" while Trovi builds it, and "unavailable" if the contents can't be read.
    async fetchVersionSummary(uuid, slug, sharing_key) {
      const token = await this.authStore.getTroviToken()
      const params = { ...(token && { access_token: token }), ...(sharing_key && { sharing_key }) }
      const res = await axios.get(`/artifacts/${uuid}/versions/${slug}/summary/`, { params })
      return res.data
    },
    // Lets authors mark the version's AI summary inaccurate, which hides it from everyone
    async setVersionSummaryRejected(uuid, slug, rejected) {
      const url = `/artifacts/${uuid}/versions/${slug}/summary/rejection/`
      return sendCommentRequest(this, rejected ? 'put' : 'delete', url)
    },
    // Has the version's AI summary written, which private artifacts only get when asked
    async requestVersionSummaryDescription(uuid, slug) {
      const url = `/artifacts/${uuid}/versions/${slug}/summary/description/`
      return sendCommentRequest(this, 'post', url)
    },
    async fetchTags() {
      if (this.tags.length > 0) {
        return
      }
      const response = await axios.get(`/meta/tags`)
      this.tags = response.data.tags.map((t) => t.tag)
    },
    async importArtifact(githubRepo, uuid = undefined) {
      await this.authStore.requireLogin()
      let token = await this.authStore.getTroviToken()
      if (token) {
        try {
          var res
          if (uuid) {
            res = await axios.put(`/import/${uuid}/?access_token=${token}`, {
              github_url: githubRepo,
            })
          } else {
            res = await axios.post(`/import/?access_token=${token}`, {
              github_url: githubRepo,
            })
          }
          if (res.status == 200) {
            Notify.create({ type: 'positive', message: 'Imported artifact' })
            this.artifactDetails[uuid] = processArtifact(this, res.data)
            return this.artifactDetails[uuid]
          } else {
            let message = errObjToMessage(res.data)
            Notify.create({
              type: 'negative',
              message: `Could not import artifact. Is trovi.json file invalid?\n${message}`,
            })
            return undefined
          }
        } catch (error) {
          console.error(error.response.data)
          Notify.create({
            type: 'negative',
            message: `Error ${error.message}\n${errObjToMessage(error.response.data)}`,
          })
        }
      } else {
        return undefined
      }
    },
    // The artifact's trovi.json, with the launch options of version, or the latest one.
    // With readme, the description is that file in the repository.
    async fetchTroviJson(uuid, { version, readme } = {}) {
      const token = await this.authStore.getTroviToken()
      const params = { ...(token && { access_token: token }), version, readme }
      try {
        const res = await axios.get(`/import/${uuid}/`, { params })
        return res.data
      } catch (error) {
        Notify.create({
          type: 'negative',
          message: `Could not make trovi.json: ${error.response ? errObjToMessage(error.response.data) : error.message}`,
        })
        return undefined
      }
    },
    async createArtifact(artifact_obj) {
      await this.authStore.requireLogin()
      let token = await this.authStore.getTroviToken()
      if (token) {
        try {
          let res = await axios.post(`/artifacts/?access_token=${token}`, artifact_obj)
          if (res.status == 201) {
            Notify.create({ type: 'positive', message: 'Created artifact' })
            let artifact = processArtifact(this, res.data)
            this.artifacts.push(artifact)
            this.artifactDetails[artifact.uuid] = artifact
            return artifact
          } else {
            let message = errObjToMessage(res.data)
            Notify.create({
              type: 'negative',
              message: `Could not create artifact.\n${message}`,
            })
            return undefined
          }
        } catch (error) {
          console.error(error)
          Notify.create({
            type: 'negative',
            message: `Error ${error.message}\n${errObjToMessage(error.response.data)}`,
          })
        }
      } else {
        return undefined
      }
    },
    async updateArtifactRoles(uuid, rolesToAdd, rolesToRemove) {
      await this.authStore.requireLogin()
      let token = await this.authStore.getTroviToken()
      if (token) {
        try {
          // Adds go first so someone changing their own role never loses access midway
          for (const role of rolesToAdd) {
            const response = await axios.post(
              `/artifacts/${uuid}/roles/?access_token=${token}`,
              role,
            )
            if (response.status !== 204) {
              throw new Error(`Failed to add role ${role}`)
            }
          }
          for (const role of rolesToRemove) {
            let urlParamRole = `&user=${role.user}&role=${role.role}`
            const response = await axios.delete(
              `/artifacts/${uuid}/roles/?access_token=${token}${urlParamRole}`,
            )
            if (response.status !== 204) {
              throw new Error(`Failed to add role ${role}`)
            }
          }
        } catch (error) {
          console.error(error)
          if (error.response) {
            Notify.create({
              type: 'negative',
              message: `Error ${error.message}\n${errObjToMessage(error.response.data)}`,
            })
          } else {
            Notify.create({ type: 'negative', message: `Error ${error.message}` })
          }
          return false
        }
        Notify.create({ type: 'positive', message: 'Updated roles' })
        return true
      } else {
        Notify.create({
          type: 'negative',
          message: 'Could not update roles, try refreshing the page.',
        })
        return false
      }
    },
    async updateArtifactLinks(uuid, orderedLinks) {
      await this.authStore.requireLogin()
      const token = await this.authStore.getTroviToken()
      if (!token) {
        Notify.create({
          type: 'negative',
          message: 'Could not update links, try refreshing the page.',
        })
        return false
      }

      try {
        // Map the ordered list to the serializer format
        const newLinked = orderedLinks.map((link, index) => ({
          relation: link.relation || 'collection', // default relation
          linked_artifact: link.linked_artifact,
          order: index, // maintain order
        }))

        const patch = [
          {
            op: 'replace',
            path: '/linked_artifacts',
            value: newLinked,
          },
        ]

        const response = await axios.put(
          `/artifacts/${uuid}/?access_token=${token}&partial=true`,
          { patch },
          { headers: { 'Content-Type': 'application/json' } },
        )

        if (response.status === 200) {
          Notify.create({ type: 'positive', message: 'Updated links' })
          this.artifactDetails[uuid] = processArtifact(this, response.data)
          return true
        } else {
          let message = errObjToMessage(response.data)
          Notify.create({ type: 'negative', message: `Failed to update links:\n${message}` })
        }
      } catch (error) {
        console.error(error)
        if (error.response) {
          Notify.create({
            type: 'negative',
            message: `Error ${error.message}\n${error.response.data.detail || ''}`,
          })
        } else {
          Notify.create({ type: 'negative', message: `Error ${error.message}` })
        }
      }
      return false
    },
    async updateArtifactVersions(uuid, versionsToRemove) {
      await this.authStore.requireLogin()
      let token = await this.authStore.getTroviToken()
      if (token) {
        try {
          for (const version_slug of versionsToRemove) {
            const response = await axios.delete(
              `/artifacts/${uuid}/versions/${version_slug}/?access_token=${token}`,
            )
            if (response.status !== 204) {
              throw new Error(`Failed to remove version ${version_slug}`)
            }
          }
        } catch (error) {
          console.error(error)
          if (error.response) {
            Notify.create({
              type: 'negative',
              message: `Error ${error.message}\n${errObjToMessage(error.response.data)}`,
            })
          } else {
            Notify.create({ type: 'negative', message: `Error ${error.message}` })
          }
          return false
        }
        Notify.create({ type: 'positive', message: 'Updated versions' })
        return true
      } else {
        Notify.create({
          type: 'negative',
          message: 'Could not update versions, try refreshing the page.',
        })
        return false
      }
    },
    async migrateArtifactVersion(uuid, slug, backed = 'zenodo') {
      await this.authStore.requireLogin()
      const token = await this.authStore.getTroviToken()
      if (!token) {
        Notify.create({
          type: 'negative',
          message: 'Could not request DOI, try refreshing the page.',
        })
        return null
      }

      try {
        const response = await axios.post(
          `/artifacts/${uuid}/versions/${slug}/migration/?access_token=${token}`,
          { backend: backed },
        )

        if (response.status !== 201) {
          Notify.create({
            type: 'negative',
            message: `DOI request failed: ${response.status} ${response.statusText}`,
          })
          return null
        }
        Notify.create({
          type: 'positive',
          message: `DOI request accepted, please check back momentarily.`,
        })
        return response.data
      } catch (err) {
        Notify.create({
          type: 'negative',
          message: `DOI request failed: ${err.message}`,
        })
        throw err
      }
    },
    async createVersion(uuid, version_obj) {
      await this.authStore.requireLogin()
      const token = await this.authStore.getTroviToken()
      if (!token) {
        Notify.create({
          type: 'negative',
          message: 'Could not create version, try refreshing the page.',
        })
        return null
      }

      try {
        const response = await axios.post(
          `/artifacts/${uuid}/versions/?access_token=${token}`,
          version_obj,
        )

        if (response.status !== 201) {
          Notify.create({
            type: 'negative',
            message: `Version create failed: ${response.status} ${response.statusText}`,
          })
          return null
        }
        Notify.create({
          type: 'positive',
          message: `New version created.`,
        })
        return response.data
      } catch (err) {
        Notify.create({
          type: 'negative',
          message: `Version create failed: ${err.message}`,
        })
        throw err
      }
    },
    async updateArtifactMetadata(uuid, patch) {
      await this.authStore.requireLogin()
      const token = await this.authStore.getTroviToken()
      if (!token) return false

      try {
        const response = await axios.put(
          `/artifacts/${uuid}/?access_token=${token}&partial=true`,
          { patch },
          { headers: { 'Content-Type': 'application/json' } },
        )

        if (response.status === 200) {
          Notify.create({
            type: 'positive',
            message: `Updated metadata successfully`,
          })
          this.artifactDetails[uuid] = processArtifact(this, response.data)
          return true
        } else {
          let message = errObjToMessage(response.data)
          Notify.create({
            type: 'negative',
            message: `Failed to update metadata:\n${message}`,
          })
        }
      } catch (error) {
        console.error(error)
        if (error.response) {
          Notify.create({
            type: 'negative',
            message: `Error ${error.message}\n${errObjToMessage(error.response.data)}`,
          })
        } else {
          Notify.create({ type: 'negative', message: `Error ${error.message}` })
        }
      }
      return false
    },
    async deleteArtifact(uuid) {
      await this.authStore.requireLogin()
      const token = await this.authStore.getTroviToken()
      if (!token) return false

      try {
        const response = await axios.delete(`/artifacts/${uuid}/?access_token=${token}`, {})

        if (response.status === 204) {
          Notify.create({
            type: 'positive',
            message: `Deleted artifact successfully`,
          })
          this.artifacts = this.artifacts.filter((a) => a.uuid !== uuid)
          delete this.artifactDetails[uuid]
          return true
        } else {
          let message = errObjToMessage(response.data)
          Notify.create({
            type: 'negative',
            message: `Failed to delete artifact:\n${message}`,
          })
          return false
        }
      } catch (error) {
        console.error(error)
        if (error.response) {
          Notify.create({
            type: 'negative',
            message: `Error ${error.message}\n${error.response.data.detail}`,
          })
        } else {
          Notify.create({ type: 'negative', message: `Error ${error.message}` })
        }
        return false
      }
    },
    async fetchComments(uuid, sharing_key) {
      const token = await this.authStore.getTroviToken()
      const response = await axios.get(`/artifacts/${uuid}/comments/`, {
        params: { access_token: token, sharing_key },
      })
      return response.data
    },
    createComment(uuid, comment) {
      return sendCommentRequest(this, 'post', `/artifacts/${uuid}/comments/`, comment)
    },
    updateComment(uuid, id, description) {
      return sendCommentRequest(this, 'patch', `/artifacts/${uuid}/comments/${id}/`, {
        description,
      })
    },
    deleteComment(uuid, id) {
      return sendCommentRequest(this, 'delete', `/artifacts/${uuid}/comments/${id}/`)
    },
    reviewComment(uuid, id, decision, decision_comment) {
      return sendCommentRequest(this, 'post', `/artifacts/${uuid}/comments/${id}/review/`, {
        decision,
        decision_comment,
      })
    },
    async fetchVerifications(uuid, sharing_key) {
      const token = await this.authStore.getTroviToken()
      const response = await axios.get(`/artifacts/${uuid}/verifications/`, {
        params: { access_token: token, sharing_key },
      })
      return response.data
    },
    async createVerification(uuid, verification) {
      const url = `/artifacts/${uuid}/verifications/`
      if (!(await sendCommentRequest(this, 'post', url, verification))) return false
      // Refresh in place so views holding this artifact pick up the new counts
      const sharing_key = new URLSearchParams(window.location.search).get('sharing_key')
      const response = await axios.get(`/artifacts/${uuid}/`, {
        params: { access_token: await this.authStore.getTroviToken(), sharing_key },
      })
      Object.assign(this.artifactDetails[uuid], processArtifact(this, response.data))
      return true
    },
  },
})
