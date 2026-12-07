<script setup>
const props = defineProps({ artifact: Object })
</script>

<template>
  <div v-if="artifact" class="row items-center q-gutter-sm text-body2">
    <div class="row items-center">
      <q-tooltip> Total Launches </q-tooltip>
      <q-icon name="visibility" class="q-mx-xs" />
      {{ artifact.computed.summedMetrics.access_count }}
    </div>
    <div class="row items-center">
      <q-tooltip>Unique Users </q-tooltip>
      <q-icon name="person" class="q-mx-xs" />
      {{ artifact.computed.summedMetrics.unique_access_count }}
    </div>
    <div class="row items-center">
      <q-tooltip> Users who ran in Jupyter </q-tooltip>
      <q-icon name="desktop_windows" class="q-mx-xs" />
      {{ artifact.computed.summedMetrics.unique_cell_execution_count }}
    </div>
    <div class="row items-center">
      <q-tooltip>
        User Verifications ({{ artifact.computed.summedMetrics.verify_failed_count }} failed)
      </q-tooltip>
      <q-icon name="verified" class="q-mx-xs" />
      {{ artifact.computed.summedMetrics.verified_count }}
    </div>
    <div class="row items-center" v-if="artifact.versions.length > 0">
      <q-tooltip> Versions </q-tooltip>
      <q-icon name="commit" class="q-mx-xs" />
      {{ artifact.versions.length }}
    </div>
    <div class="row items-center" v-if="artifact.computed.collection.length > 0">
      <q-tooltip> Linked Artifacts </q-tooltip>
      <q-icon name="link" class="q-mx-xs" />
      {{ artifact.computed.collection.length }}
    </div>
    <div class="row items-center" v-if="artifact.computed.basedOnThis.length > 0">
      <q-tooltip> Artifacts based on this one </q-tooltip>
      <q-icon name="fork_right" class="q-mx-xs" />
      {{ artifact.computed.basedOnThis.length }}
    </div>
    <div>
      <div class="q-ml-lg">
        <q-tooltip> Last updated </q-tooltip>
        {{ artifact.updated_at }}
      </div>
    </div>
  </div>
</template>
