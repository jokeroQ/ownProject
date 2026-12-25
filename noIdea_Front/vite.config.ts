import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import AutoImport from 'unplugin-auto-import/vite';
import Components from 'unplugin-vue-components/vite';
import { ElementPlusResolver } from 'unplugin-vue-components/resolvers';
import { resolve } from 'path';
import { readdirSync, readFileSync } from 'node:fs';
// 导入`IconsResolver`来解析图标
import Icons from 'unplugin-icons/vite';
import IconsResolver from 'unplugin-icons/resolver';
// https://vitejs.dev/config/
export default defineConfig({
  cacheDir: process.env.VITE_CACHE_DIR || 'node_modules/.vite',
  optimizeDeps: {
    include: [
      'echarts/core',
      'echarts/components',
      'echarts/renderers',
      'echarts/charts',
      // The lazy reports route imports these styles through the component resolver.
      'element-plus/es/components/date-picker/style/css',
    ],
  },
  server: {
    watch: {
      // Generated type declarations must not reload pages or discard open dialogs.
      ignored: ['**/auto-imports.d.ts', '**/components.d.ts', '**/.eslintrc-auto-import.json'],
    },
  },
  plugins: [
    vue(),
    // PDF.js requests these assets by their original names when a page needs them.
    {
      name: 'local-pdf-resources',
      apply: 'build',
      generateBundle() {
        const root = resolve(__dirname, 'node_modules/pdfjs-dist');
        const files = ['cmaps', 'standard_fonts', 'wasm', 'iccs'].flatMap((dir) =>
          readdirSync(resolve(root, dir)).map((name) => dir + '/' + name),
        );
        for (const file of ['LICENSE', ...files]) {
          this.emitFile({
            type: 'asset',
            fileName: 'pdfjs/' + file,
            source: readFileSync(resolve(root, file)),
          });
        }
      },
    },
    AutoImport({
      imports: ['vue', 'vue-router'],
      resolvers: [ElementPlusResolver(), IconsResolver({ prefix: 'Icon' })], // 添加 IconsResolver
      dts: 'src/auto-imports.d.ts',
      eslintrc: {
        enabled: true,
        filepath: './.eslintrc-auto-import.json',
        globalsPropValue: 'readonly',
      },
    }),
    Components({
      resolvers: [
        ElementPlusResolver(),
        IconsResolver({ enabledCollections: ['ep'] }), // 为 Element Plus 图标库添加支持
      ],
      dts: 'src/components.d.ts',
    }),
    Icons({
      autoInstall: true, // 自动安装图标
    }),
  ],
  resolve: {
    alias: {
      '@': resolve(__dirname, 'src'),
      '@views': resolve(__dirname, 'src/views'),
    },
  },
});
