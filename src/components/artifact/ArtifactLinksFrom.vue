<script setup>
import { computed } from 'vue'

const props = defineProps({ artifact: Object, links: Array, title: String })

// Compute a sorted list with owned items first
const sortedLinkedFrom = computed(() => {
  return [...props.links].sort((a, b) => {
    const owner = props.artifact.owner_urn
    const aOwned = a.linked_from_owner === owner ? 0 : 1
    const bOwned = b.linked_from_owner === owner ? 0 : 1
    return aOwned - bOwned
  })
})
</script>

<template>
  <div v-if="links.length > 0" class="q-mb-lg">
    <h2 class="text-h6 text-primary">{{ title }}</h2>
    <ol class="q-mb-sm">
      <li v-for="a in sortedLinkedFrom" :key="a.source_artifact">
        <router-link :to="`/artifacts/${a.source_artifact}`">
          {{ a.linked_from_title }}
        </router-link>
      </li>
    </ol>
  </div>
</template>
