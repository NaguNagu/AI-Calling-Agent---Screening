// What a calling campaign can be for. Keep in step with the campaigns_purpose_check constraint
// and supabase/functions/generate-campaign.
export const PURPOSES = [
  { value: 'sales_leads', label: 'Sales & lead follow-up', example: 'Follow up people who enquired about our scooters: which model they like, their budget, and book a test ride.' },
  { value: 'customer_feedback', label: 'Customer feedback', example: 'Ask customers who visited our clinic last week how their visit went and what we can improve.' },
  { value: 'appointments', label: 'Appointment booking or reminder', example: 'Remind customers about their car service due this month and book a convenient date and time.' },
  { value: 'payment_reminder', label: 'Payment reminder', example: 'Politely remind customers their monthly fee is due and ask when they plan to pay.' },
  { value: 'event_invite', label: 'Event invitation', example: 'Invite past customers to our open house on Saturday and confirm if they will attend.' },
  { value: 'recruitment', label: 'Job candidate screening', example: 'Screen applicants for a sales executive job in Chennai: experience, notice period, salary and interview time.' },
  { value: 'other', label: 'Something else', example: 'Describe who you are calling and what you want to find out.' },
]

export const purposeLabel = (value) => PURPOSES.find(p => p.value === value)?.label || 'Calling campaign'
