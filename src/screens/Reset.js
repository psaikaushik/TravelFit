import React from 'react'
import { useNavigation } from '@react-navigation/native'
import auth from '@react-native-firebase/auth'
import { Button, useToast } from 'native-base'
import { useForm } from 'react-hook-form'
import { EmailInput } from '../components/FormInput'
import AuthScreen from '../components/AuthScreen'

const Login = () => {
  const { goBack } = useNavigation()
  const toast = useToast()
  const {
    control,
    handleSubmit,
    formState: { errors, isSubmitting }
  } = useForm()

  const handleReset = async (data) => {
    const showConfirmation = () => {
      toast.show({
        status: 'success',
        description: 'If an account exists for that address, you’ll receive a reset link.'
      })
      goBack()
    }
    try {
      await auth().sendPasswordResetEmail(data.email.trim())
      showConfirmation()
    } catch (error) {
      if (error.code === 'auth/user-not-found') {
        showConfirmation()
        return
      }
      toast.show({
        status: 'error',
        description: 'Could not send the reset link. Check your connection and try again.'
      })
    }
  }

  return (
    <AuthScreen title="Reset Password">
      <EmailInput
        testID="reset-password-email"
        mt="30px"
        control={control}
        errors={errors}
      />
      <Button
        size="lg"
        variant="primary"
        mt="40px"
        isLoading={isSubmitting}
        onPress={handleSubmit(handleReset)}
        testID="reset-password-submit"
      >
        Send Reset Link
      </Button>
    </AuthScreen>
  )
}

export default Login
