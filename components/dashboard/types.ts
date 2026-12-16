export interface DashboardStats {
  metrics: {
    totalMembers: number;
    thisMonthGiving: number;
    thisYearGiving: number;
    recentServicesCount: number;
    averageAttendance: number;
    activeMembers: number;
    inactiveMembers: number;
  };
  trends: {
    monthlyGiving: Array<{ month: string; amount: number }>;
    monthlyAttendance: Array<{ month: string; average: number }>;
  };
}

export interface RecentStatusChange {
  id: string;
  firstName: string;
  lastName: string;
  changeType:
    | "transfer_in"
    | "transfer_out"
    | "received"
    | "removed"
    | "deceased";
  date: string;
  receivedBy?: string;
  removedBy?: string;
  householdName: string | null;
}

export interface RecentService {
  serviceId: string;
  serviceDate: string;
  serviceType: string;
  serviceTime: string | null;
  attendeesCount: number;
  communionCount: number;
}

export interface RecentGivingByService {
  serviceId: string;
  serviceDate: string;
  serviceType: string;
  serviceTime: string | null;
  categoryTotals: Array<{
    categoryId: string;
    categoryName: string;
    amount: number;
  }>;
  totalAmount: number;
}

export interface UpcomingEvent {
  type: string;
  label: string;
  date: string;
  /** Which anniversary this is, e.g. 25 */
  years?: number;
  memberId?: string;
  householdId?: string;
  memberName?: string;
  householdName?: string;
}
