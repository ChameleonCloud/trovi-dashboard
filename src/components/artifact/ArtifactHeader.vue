<script setup>
import ArtifactBadge from '@/components/artifact/ArtifactBadge.vue'
const props = defineProps({ artifact: Object })
</script>

<template>
  <div class="row items-center justify-between q-mb-md q-my-sm">
    <div class="q-mr-sm">
      <h1 class="text-h3 text-primary">
        {{ artifact.title }}
      </h1>
      <div v-if="artifact.computed.basedOn.length > 0" class="text-body2 text-grey-7">
        <q-icon name="fork_right" />
        Based on
        <template v-for="(link, index) in artifact.computed.basedOn" :key="link.linked_artifact">
          <span v-if="index > 0">, </span>
          <router-link :to="`/artifacts/${link.linked_artifact}`">{{
            link.linked_title
          }}</router-link>
        </template>
      </div>
    </div>

    <div class="row items-center q-gutter-sm">
      <span v-if="artifact.visibility === 'private' && !artifact.computed.hasDoi">
        <i class="pi pi-eye-slash"></i>
      </span>

      <template v-for="(badge, index) in artifact.badges" :key="index">
        <ArtifactBadge :badge="badge" />
      </template>

      <RouterLink
        v-if="artifact?.computed?.canEdit()"
        :to="'/artifacts/' + artifact.uuid + '/edit'"
      >
        <q-btn color="secondary" label="Edit" />
      </RouterLink>
    </div>
  </div>
</template>
