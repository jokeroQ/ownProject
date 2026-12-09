//注册页面
<template>
  <div class="register-page app-auth-shell">
    <el-button
      class="auth-back app-icon-button"
      type="primary"
      :icon="Back"
      circle
      aria-label="返回登录"
      title="返回登录"
      :disabled="submitting"
      @click="goBack"
    />
    <p class="app-auth-intro">让常用网址与灵感，各有其所</p>
    <section class="app-auth-card">
      <header class="app-auth-heading"><h1>创建你的收藏空间</h1></header>
      <el-form
        class="app-form"
        label-width="calc(var(--app-form-label-width) + var(--app-form-column-gap))"
        label-position="right"
        :model="formLabelAlign"
        :disabled="submitting"
        @submit.prevent="onSubmit"
      >
        <el-form-item label="用户名">
          <el-input v-model="formLabelAlign.username" />
        </el-form-item>
        <el-form-item label="密码">
          <el-input v-model="formLabelAlign.password" type="password" show-password />
        </el-form-item>
        <el-form-item label="邮箱">
          <el-input v-model="formLabelAlign.email" />
        </el-form-item>
        <div class="app-auth-actions">
          <el-button type="primary" native-type="submit" :loading="submitting">注册</el-button>
        </div>
      </el-form>
    </section>
  </div>
</template>

<script lang="ts" setup>
defineOptions({ name: 'RegisterPage' });
import { reactive, ref } from 'vue';
import { Back } from '@element-plus/icons-vue';
import { useRoute, useRouter } from 'vue-router';
import { postRequest } from '../../utils/httpService';
import { showErrorMessage } from '@/utils/errors';
const router = useRouter();
const route = useRoute();
const submitting = ref(false);
const formLabelAlign = reactive({
  username: '',
  password: '',
  email: '',
});
interface User {
  id: number;
  username: string;
  email: string;
}
//提交注册
const onSubmit = async () => {
  if (submitting.value) return;
  submitting.value = true;
  try {
    await postRequest<User>('/users/register', formLabelAlign);
    ElMessage({
      message: '注册成功',
      type: 'success',
    });
    await goBack();
  } catch (error) {
    showErrorMessage(error, '注册失败');
  } finally {
    submitting.value = false;
  }
};
const goBack = () => {
  return router.replace({ name: 'login', query: { redirect: route.query.redirect } });
};
</script>
