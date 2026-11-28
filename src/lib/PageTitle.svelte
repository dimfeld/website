<script lang="ts">
  interface Props {
    /** The page title. Leave empty for the site name only. */
    title?: string;
  }

  let { title = '' }: Props = $props();
</script>

<svelte:head>
  <title>{title ? `${title} - Daniel Imfeld` : 'Daniel Imfeld'}</title>
</svelte:head>
