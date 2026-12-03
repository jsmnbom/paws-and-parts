import type { ComputedRef, InjectionKey } from 'vue'
import type { UiSize } from '../../lib/formFields'
import { computed, inject } from 'vue'

/** What a FormField hands the control(s) inside it. */
export interface FormFieldContext {
  size: ComputedRef<UiSize>
  invalid: ComputedRef<boolean>
  errorId: string
  /** The label's target id: only the first control to ask gets it. */
  claimId: () => string | undefined
}

export const formFieldKey: InjectionKey<FormFieldContext> = Symbol('form-field')

/** A control's id, size and invalid state, from its own props or the enclosing FormField. */
export function useFormField(props: { id?: string, size?: UiSize, invalid?: boolean }) {
  const field = inject(formFieldKey, null)
  const id = props.id ?? field?.claimId()
  return {
    id,
    size: computed<UiSize>(() => props.size ?? field?.size.value ?? 'md'),
    invalid: computed(() => props.invalid ?? field?.invalid.value ?? false),
    describedBy: computed(() => (field?.invalid.value ? field.errorId : undefined)),
  }
}
