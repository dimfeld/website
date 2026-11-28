<script>
  import '../app.css';
  import { refreshAll } from '$app/navigation';
  import Nav from './_Nav.svelte';
  /**
   * @typedef {Object} Props
   * @property {import('svelte').Snippet} [children]
   */

  /** @type {Props} */
  let { children } = $props();

  if (import.meta.hot) {
    import.meta.hot.on('content-update', (data) => {
      refreshAll();
    });
  }
</script>

<div class="flex min-h-screen flex-col">
  <Nav />
  {@render children?.()}
</div>
