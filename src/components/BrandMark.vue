<script setup lang="ts">
defineProps<{
  size?: 'sm' | 'md' | 'lg';
  badge?: boolean;
}>();
</script>

<template>
  <span
    v-if="badge"
    class="inline-flex items-center justify-center rounded-2xl bg-[#1769F5] shadow-md shadow-[#1769F5]/25 shrink-0"
    :class="size === 'lg' ? 'w-12 h-12 p-2' : size === 'sm' ? 'w-8 h-8 p-1.5' : 'w-10 h-10 p-1.5'"
    aria-hidden="true"
  >
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="240 200 780 570" class="w-full h-full">
      <path
        fill="#FFFFFF"
        d="M267 584C267 498 330 426 420 402C432 400 433 389 438 372C464 291 543 233 636 233C739 233 824 315 832 423C918 422 989 494 989 584C989 671 918 741 832 741H419L350 723C300 698 267 646 267 584Z"
      />
      <path
        fill="#1769F5"
        d="M350 741L424 619Q433 602 452 602H536V528Q536 505 559 505H636L702 420L678 400L789 360V498L750 466L674 553Q666 564 650 564H596V636Q596 659 573 659H459L410 741Z"
      />
    </svg>
  </span>
  <svg
    v-else
    xmlns="http://www.w3.org/2000/svg"
    viewBox="240 200 780 570"
    :class="size === 'lg' ? 'w-11 h-8' : size === 'sm' ? 'w-7 h-5' : 'w-9 h-7'"
    class="shrink-0"
    aria-hidden="true"
  >
    <path
      fill="#1769F5"
      d="M267 584C267 498 330 426 420 402C432 400 433 389 438 372C464 291 543 233 636 233C739 233 824 315 832 423C918 422 989 494 989 584C989 671 918 741 832 741H419L350 723C300 698 267 646 267 584Z"
    />
    <path
      fill="#FFFFFF"
      d="M350 741L424 619Q433 602 452 602H536V528Q536 505 559 505H636L702 420L678 400L789 360V498L750 466L674 553Q666 564 650 564H596V636Q596 659 573 659H459L410 741Z"
    />
  </svg>
</template>
