<script setup>
import { computed, onMounted, onUnmounted, reactive } from 'vue'
import { useRoute } from 'vue-router'
import { Dialog, copyToClipboard, format } from 'quasar'
import { marked } from 'marked'
import DOMPurify from 'dompurify'
import { useArtifactsStore } from '@/stores/artifact'

const props = defineProps({ artifact: Object, version_slug: String })

const route = useRoute()
const artifactsStore = useArtifactsStore()

const state = reactive({ summary: null, attempt: 0, expanded: false, copied: false })
let timer = null
// Quickly at first, then every 30s, for about as long as a build is allowed to take
const POLL_DELAY = (attempt) => (attempt < 20 ? 3000 : 30000)
const POLL_ATTEMPTS = 40

const KINDS = [
  ['.ipynb', 'notebook'],
  ['.sh', 'shell script'],
  ['.py', 'Python file'],
]

async function load(attempt = 0) {
  clearTimeout(timer)
  state.attempt = attempt
  try {
    state.summary = await artifactsStore.fetchVersionSummary(
      props.artifact.uuid,
      props.version_slug,
      route.query.sharing_key,
    )
  } catch (error) {
    console.error('Error fetching artifact summary', error)
    state.summary = null
    return
  }
  if (state.summary.status === 'pending' && attempt < POLL_ATTEMPTS) {
    timer = setTimeout(() => load(attempt + 1), POLL_DELAY(attempt))
  }
}

onMounted(load)
onUnmounted(() => clearTimeout(timer))

const canEdit = computed(() => props.artifact.computed.canEdit())

async function setRejected(rejected) {
  const { uuid } = props.artifact
  if (await artifactsStore.setVersionSummaryRejected(uuid, props.version_slug, rejected)) {
    await load()
  }
}

function reject() {
  Dialog.create({
    title: 'Mark this summary as inaccurate?',
    message: 'It will be hidden from everyone viewing this artifact. You can undo this.',
    ok: { label: 'Hide summary' },
    cancel: true,
  }).onOk(() => setRejected(true))
}

function requestDescription() {
  Dialog.create({
    title: 'Generate an AI summary?',
    message:
      "This sends this artifact's description and excerpts of this version's files to " +
      "Chameleon's AI provider. The summary is shown to everyone who can view the artifact.",
    ok: { label: 'Generate' },
    cancel: true,
  }).onOk(async () => {
    const { uuid } = props.artifact
    if (await artifactsStore.requestVersionSummaryDescription(uuid, props.version_slug)) {
      await load()
    }
  })
}

// Authors also see why there's nothing to show
const visible = computed(() => {
  const summary = state.summary
  return (
    summary &&
    (summary.status === 'pending' || summary.files.length || (canEdit.value && summary.error))
  )
})

const canRequestDescription = computed(() => {
  const summary = state.summary
  return (
    canEdit.value &&
    summary.descriptions_enabled &&
    summary.status === 'ready' &&
    summary.files.length
  )
})

// The model writes Markdown from the artifact's own files, which could try to slip in
// links or images, so only basic formatting is kept. It's asked for an overview, then
// lists, so the overview is shown on its own until expanded.
const descriptionMarkup = computed(() => {
  const [overview, ...details] = state.summary.description.trim().split(/\n\s*\n/)
  return [overview, details.join('\n\n')].map((markdown) =>
    DOMPurify.sanitize(marked(markdown), {
      ALLOWED_TAGS: ['p', 'ul', 'ol', 'li', 'strong', 'em', 'code', 'br'],
      ALLOWED_ATTR: [],
    }),
  )
})

const counts = computed(() => {
  const files = state.summary.files
  return [
    ...KINDS.map(([ext, label]) => [files.filter(([path]) => path.endsWith(ext)).length, label])
      .filter(([n]) => n)
      .map(([n, label]) => `${n} ${label}${n === 1 ? '' : 's'}`),
    `${files.length}${state.summary.truncated ? '+' : ''} files total`,
  ]
})

// Nests the flat [path, size] listing into QTree nodes
const nodes = computed(() => {
  const root = { children: [] }
  const dirs = {}
  for (const [path, size] of state.summary.files) {
    const parts = path.split('/')
    let parent = root
    for (let i = 1; i < parts.length; i++) {
      const key = parts.slice(0, i).join('/')
      if (!dirs[key]) {
        dirs[key] = { key, label: parts[i - 1], icon: 'folder', children: [] }
        parent.children.push(dirs[key])
      }
      parent = dirs[key]
    }
    parent.children.push({ key: path, label: parts.at(-1), icon: 'description', size })
  }
  return root.children
})

// The repo and ref come from the author's URN, so they're quoted before being copied
// into someone's shell
const shellQuote = (s) => (/^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`)

const cloneCommands = computed(() => {
  const { github_url, github_repo, git_ref } = props.artifact.computed
  const commands = [`git clone ${shellQuote(github_url)}`]
  if (git_ref)
    commands.push(
      `cd ${shellQuote(github_repo.split('/').pop())}`,
      `git checkout ${shellQuote(git_ref)}`,
    )
  return commands.join('\n')
})

// Trovi only has a download link for archives it stores, git repos on GitHub and GitLab,
// and archive URLs. http contents without setups are External listings of a web page.
const downloadable = computed(() => {
  const version = props.artifact.versions.find((v) => v.slug === props.version_slug)
  const urn = version?.contents.urn
  return (
    /^urn:trovi:contents:(chameleon|zenodo):/.test(urn) ||
    /^urn:trovi:contents:git:(https|git):\/\/(github|gitlab)\.com\//.test(urn) ||
    (/^urn:trovi:contents:http:/.test(urn) && version.environment_setup?.length > 0)
  )
})

function copyClone() {
  copyToClipboard(cloneCommands.value).then(() => {
    state.copied = true
    setTimeout(() => (state.copied = false), 1400)
  })
}
</script>

<template>
  <div v-if="visible || downloadable || artifact.computed.github_url" class="q-mb-md">
    <h2 class="text-h6 text-primary">What's Inside</h2>

    <template v-if="state.summary?.status === 'pending'">
      <div v-if="state.attempt < POLL_ATTEMPTS" class="row items-center q-gutter-sm">
        <q-spinner color="primary" size="sm" />
        <span class="text-body2">
          Summarizing this artifact's contents…
          {{ state.attempt >= 20 ? 'This can take a few minutes.' : '' }}
        </span>
      </div>
      <div v-else class="text-body2">Still summarizing. Check back later.</div>
    </template>

    <template v-else-if="visible">
      <div v-if="canEdit && state.summary.error" class="text-caption text-negative q-mb-sm">
        {{
          state.summary.status === 'failed'
            ? `Couldn't summarize this version. ${state.summary.error}`
            : `This version can't be summarized. ${state.summary.error}`
        }}
      </div>

      <q-card v-if="state.summary.description" flat bordered class="q-mb-sm">
        <q-card-section class="row items-center q-gutter-xs q-pb-none">
          <q-icon name="auto_awesome" color="primary" size="xs" />
          <span class="text-subtitle2">AI summary</span>
          <q-space />
          <q-btn
            v-if="canEdit"
            flat
            dense
            no-caps
            size="sm"
            icon="flag"
            label="Mark inaccurate"
            @click="reject"
          />
        </q-card-section>
        <q-card-section class="text-body2 q-pb-xs">
          <div v-html="descriptionMarkup[0]"></div>
          <q-slide-transition>
            <div v-show="state.expanded" v-html="descriptionMarkup[1]"></div>
          </q-slide-transition>
          <q-btn
            v-if="descriptionMarkup[1]"
            flat
            dense
            no-caps
            size="sm"
            color="primary"
            :label="state.expanded ? 'Show less' : 'Show more'"
            :icon-right="state.expanded ? 'expand_less' : 'expand_more'"
            @click="state.expanded = !state.expanded"
          />
        </q-card-section>
        <q-card-section class="text-caption text-grey-7 q-pt-none">
          Generated from this version's files, not written by the authors. It may contain mistakes.
        </q-card-section>
      </q-card>
      <div
        v-else-if="state.summary.rejected && canEdit"
        class="row items-center text-caption text-grey-7 q-mb-sm"
      >
        The AI summary was marked inaccurate, so it's hidden from everyone.
        <q-btn
          flat
          dense
          no-caps
          size="sm"
          color="primary"
          label="Undo"
          @click="setRejected(false)"
        />
      </div>
      <div
        v-else-if="canRequestDescription"
        class="row items-center text-caption text-grey-7 q-mb-sm"
      >
        {{
          artifact.visibility === 'private'
            ? "This artifact is private, so it doesn't get an AI summary automatically."
            : 'There is no AI summary yet.'
        }}
        <q-btn
          flat
          dense
          no-caps
          size="sm"
          color="primary"
          icon="auto_awesome"
          label="Generate AI summary"
          @click="requestDescription"
        />
      </div>

      <div v-if="state.summary.files.length" class="row q-gutter-xs q-mb-sm">
        <q-chip v-for="count in counts" :key="count" dense outline>
          {{ count }}
        </q-chip>
      </div>

      <q-expansion-item
        v-if="state.summary.files.length"
        dense
        icon="folder_open"
        label="File tree"
      >
        <q-tree :nodes="nodes" node-key="key" dense>
          <template #default-header="{ node }">
            <q-icon :name="node.icon" size="xs" class="q-mr-sm" />
            <span class="ellipsis" :title="node.label">{{ node.label }}</span>
            <span v-if="node.size !== undefined" class="text-caption text-grey-7 q-ml-sm">
              {{ format.humanStorageSize(node.size) }}
            </span>
          </template>
        </q-tree>
      </q-expansion-item>
    </template>

    <q-expansion-item
      v-if="artifact.computed.github_url"
      dense
      icon="terminal"
      label="Clone with Git"
    >
      <div class="relative-position">
        <pre
          class="code q-ma-none"
          style="white-space: pre-wrap; overflow-wrap: anywhere; padding-right: 40px"
          >{{ cloneCommands }}</pre>
        <q-btn
          flat
          dense
          round
          size="sm"
          class="absolute-top-right q-ma-xs"
          :icon="state.copied ? 'check' : 'content_copy'"
          @click="copyClone"
        >
          <q-tooltip>{{ state.copied ? 'Copied' : 'Copy' }}</q-tooltip>
        </q-btn>
      </div>
    </q-expansion-item>

    <div
      v-if="downloadable || artifact.computed.github_url"
      class="row no-wrap q-gutter-sm q-mt-xs"
    >
      <q-btn
        v-if="downloadable"
        outline
        color="primary"
        icon="download"
        label="Download"
        :href="artifact.computed.get_chameleon_download_url(version_slug, route.query.sharing_key)"
        target="_blank"
        class="col"
      />
      <q-btn
        v-if="artifact.computed.github_url"
        outline
        color="primary"
        :href="artifact.computed.github_url"
        target="_blank"
        class="col"
      >
        <i class="pi pi-github q-mr-sm" />GitHub
      </q-btn>
    </div>
  </div>
</template>
