<script>
  import '../app.css';
  import Nav from './_Nav.svelte';
  /**
   * @typedef {Object} Props
   * @property {import('svelte').Snippet} [children]
   */

  /** @type {Props} */
  let { children } = $props();
</script>

<div class="flex min-h-screen flex-col">
  <Nav />
  {@render children?.()}
</div>
