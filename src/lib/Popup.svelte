<script>
  import { fade } from 'svelte/transition';

  /**
   * @typedef {Object} Props
   * @property {boolean} [visible]
   * @property {any} [triggerElement]
   * @property {string} [style]
   * @property {string} [containerClass]
   * @property {string} [class]
   * @property {import('svelte').Snippet} [children]
   * @property {() => void} [onclose]
   */

  /** @type {Props} */
  let {
    visible = $bindable(false),
    triggerElement = undefined,
    style = '',
    containerClass = '',
    class: classNames = '',
    children,
    onclose,
  } = $props();

  function clickOutside(node, cb) {
    var handleOutsideClick = ({ target }) => {
      if (
        node.offsetParent !== null &&
        !node.contains(target) &&
        (!triggerElement || !triggerElement.contains(target))
      ) {
        cb();
      }
    };

    window.addEventListener('click', handleOutsideClick);
    window.addEventListener('touchend', handleOutsideClick);
    return {
      destroy: () => {
        window.removeEventListener('click', handleOutsideClick);
        window.removeEventListener('touchend', handleOutsideClick);
      },
    };
  }

  function hide() {
    visible = false;
    onclose?.();
  }
</script>

{#if visible}
  <div
    use:clickOutside={hide}
    transition:fade={{ duration: 200 }}
    {style}
    class="absolute z-20 pb-4 flex flex-col {containerClass}">
    <div class="bg-white rounded-md shadow-lg {classNames}">
      {@render children?.()}
    </div>
  </div>
{/if}
