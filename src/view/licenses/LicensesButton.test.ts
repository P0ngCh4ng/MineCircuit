import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import LicensesButton from './LicensesButton.vue'

describe('LicensesButton（使っているもののライセンス）', () => {
  it('押すとライセンスの一覧を出し、「閉じる」で消す', async () => {
    const wrapper = mount(LicensesButton)
    expect(wrapper.find('[role="dialog"]').exists()).toBe(false)

    await wrapper.get('[data-action="licenses"]').trigger('click')
    await vi.waitFor(() => expect(wrapper.find('[data-testid="licenses-text"]').exists()).toBe(true))
    const text = wrapper.get('[data-testid="licenses-text"]').text()
    expect(text).toContain('The Create Team / The Creators of Create')
    expect(text).toContain('Permission is hereby granted, free of charge')

    await wrapper.get('[data-action="close-licenses"]').trigger('click')
    expect(wrapper.find('[role="dialog"]').exists()).toBe(false)
  })
})
