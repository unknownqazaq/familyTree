<template>
  <div class="about-view">
    <div class="about-hero card">
      <span class="overline">{{ t('aboutPage.overline') }}</span>
      <h1>{{ t('aboutPage.title') }}</h1>
      <p class="lead">{{ t('aboutPage.lead') }}</p>
    </div>

    <div class="about-sections">
      <div class="card about-section">
        <h2>{{ t('aboutPage.missionTitle') }}</h2>
        <p>{{ t('aboutPage.mission') }}</p>
      </div>

      <div class="card about-section">
        <h2>{{ t('aboutPage.howTitle') }}</h2>
        <div class="steps">
          <div v-for="i in STEPS" :key="i" class="step">
            <div class="step-num">{{ i + 1 }}</div>
            <div>
              <h4>{{ t(`aboutPage.steps.${i}.title`) }}</h4>
              <p>{{ t(`aboutPage.steps.${i}.body`) }}</p>
            </div>
          </div>
        </div>
      </div>

      <div class="card about-section">
        <h2>{{ t('aboutPage.accessTitle') }}</h2>
        <p>{{ t('aboutPage.access') }}</p>
      </div>
    </div>

    <div class="about-cta card">
      <h2>{{ t('aboutPage.ctaTitle') }}</h2>
      <p>{{ t('aboutPage.cta') }}</p>
      <div class="cta-actions">
        <router-link v-if="!authStore.isAuthenticated" to="/register" class="btn-primary">{{ t('aboutPage.register') }}</router-link>
        <router-link to="/tree" :class="authStore.isAuthenticated ? 'btn-primary' : 'btn-secondary'">{{ t('aboutPage.openTree') }}</router-link>
      </div>
    </div>
  </div>
</template>

<script setup>
import { useI18n } from 'vue-i18n'
import { useAuthStore } from '../stores/auth'

const { t } = useI18n()
const authStore = useAuthStore()
/** Indexes of aboutPage.steps (the same four in every locale). */
const STEPS = [0, 1, 2, 3]
</script>

<style scoped>
.about-view {
  max-width: 860px;
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  gap: 24px;
}

.about-hero, .about-cta {
  padding: 32px;
  margin-bottom: 0;
}

.about-hero {
  text-align: center;
  border-bottom: 3px solid var(--accent);
}

.overline {
  display: block;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--accent);
  margin-bottom: 12px;
}

h1 { font-size: 32px; font-weight: 700; color: var(--text); margin-bottom: 16px; }

.lead {
  font-size: 15px;
  color: var(--text-2);
  max-width: 600px;
  margin: 0 auto;
  line-height: 1.7;
}

.about-sections { display: flex; flex-direction: column; gap: 24px; }

.about-section h2 {
  font-size: 22px;
  font-weight: 600;
  color: var(--text);
  margin-bottom: 16px;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--line);
}

.about-section p { font-size: 15px; color: var(--text); line-height: 1.7; }

.steps { display: flex; flex-direction: column; gap: 20px; margin-top: 8px; }

.step { display: flex; gap: 16px; align-items: flex-start; }

.step-num {
  width: 32px;
  height: 32px;
  background: var(--accent);
  color: var(--accent-contrast);
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 14px;
  font-weight: 700;
  flex-shrink: 0;
}

.step h4 { font-size: 15px; font-weight: 600; color: var(--text); margin-bottom: 4px; }
.step p  { font-size: 14px; color: var(--text-2); }

.about-cta {
  text-align: center;
  background: var(--bg-2);
}

.about-cta h2 { font-size: 24px; font-weight: 600; color: var(--text); margin-bottom: 12px; }
.about-cta p  { font-size: 15px; color: var(--text-2); margin-bottom: 24px; }

.cta-actions { display: flex; justify-content: center; gap: 12px; }
</style>
