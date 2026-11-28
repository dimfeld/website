<script>
  import { onDestroy } from 'svelte';
  import { formatDistanceToNowStrict } from 'date-fns';

  /**
   * @typedef {Object} Props
   * @property {string} [prefix]
   * @property {string} [suffix]
   */

  /** @type {Props} */
  let { prefix = 'You have been reading this page for ', suffix = '.' } = $props();

  let startTime = new Date();
  let since = $state('0 seconds');
  let timer = setInterval(() => {
    since = formatDistanceToNowStrict(startTime);
  }, 1000);
  onDestroy(() => {
    clearTimeout(timer);
  });

  let output = $derived([prefix, since, suffix].filter(Boolean).join(''));
</script>

<div class="font-sans mx-auto p-4 w-5/6 bg-gray-200 border border-teal-700">
  {output}
</div>
