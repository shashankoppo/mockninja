export function notificationTarget(type: string): string {
  switch (type) {
    case 'PAYMENT_SUCCESS':
    case 'PAYMENT_FAILED':
    case 'PLAN_RENEWED':
    case 'PLAN_UPGRADED':
    case 'PLAN_EXPIRING':
    case 'PLAN_EXPIRED':
    case 'REFUND_APPROVED':
    case 'REFUND_REJECTED':
    case 'AMOUNT_MISMATCH':
      return '/billing';
    case 'DAILY_PRACTICE':
      return '/dpp';
    case 'NEW_TEST':
    case 'NEW_MOCK':
      return '/mocks';
    case 'SUPPORT_INQUIRY':
    case 'SUPPORT_REPLY':
      return '/notifications';
    case 'QUESTION_REPORT':
      return '/report-question';
    case 'WEEKLY_REPORT':
      return '/performance';
    case 'LEADERBOARD_RANK':
    case 'LEADERBOARD_OVERTAKE':
      return '/leaderboard';
    case 'GUARDIAN_CONSENT':
    case 'GUARDIAN_DECLINED':
      return '/account';
    default:
      return '/notifications';
  }
}
