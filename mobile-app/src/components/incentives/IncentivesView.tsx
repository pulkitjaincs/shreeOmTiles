import React, { useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ActivityIndicator,
  TouchableOpacity,
  TextInput,
  ScrollView,
  Alert,
} from 'react-native';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { CalendarModal } from '@/components/ui/CalendarModal';
import { useTheme, useThemedStyles, ThemeColors } from '@/lib/theme-context';
import { mobileApiRequest } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { formatINR } from '@/lib/formatters';
import { Ionicons } from '@expo/vector-icons';

interface IncentiveTier {
  id: string;
  label: string;
  minSales: number;
  rewardAmount: number;
}

interface StaffIncentiveEntry {
  id: string;
  name: string;
  phone: string;
  role: string;
  invoiceCount: number;
  grossSales: number;
  returnsTotal: number;
  netSales: number;
  tilesNetSales: number;
  tilesReward: number;
  amountToNextTilesSlab: number;
  tierReward: number;
  itemReward: number;
  itemBreakdown: Array<{
    productId: string;
    productName: string;
    unit: string;
    netQty: number;
    netIncentive: number;
  }>;
  totalEarned: number;
  paidAmount: number;
  balancePayable: number;
}

type IncentivePreset = 'today' | '7d' | '30d' | 'month' | 'all' | 'custom';

export function IncentivesView() {
  const { user } = useAuth();
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const isSalesman = user?.role === 'SALESMAN';
  const canConfigure = user?.role === 'OWNER' || user?.role === 'ADMIN';
  const canPayout = user?.role === 'OWNER' || user?.role === 'ADMIN' || user?.role === 'ACCOUNTANT';

  const [preset, setPreset] = useState<IncentivePreset>('month');
  const [month, setMonth] = useState(() => {
    const ist = new Date(Date.now() + 330 * 60 * 1000);
    return ist.toISOString().slice(0, 7);
  });
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [calendarOpen, setCalendarOpen] = useState(false);

  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<any>(null);
  const [showConfig, setShowConfig] = useState(false);
  const [tiers, setTiers] = useState<IncentiveTier[]>([]);
  const [savingConfig, setSavingConfig] = useState(false);

  const loadSummary = useCallback(async () => {
    if (preset === 'custom' && (!customFrom || !customTo)) return;
    setLoading(true);
    try {
      const q = new URLSearchParams();
      q.set('preset', preset);
      if (preset === 'month') q.set('month', month);
      else if (preset === 'custom') {
        q.set('from', customFrom);
        q.set('to', customTo);
      }
      const res = await mobileApiRequest<any>(`/incentives/summary?${q.toString()}`);
      setData(res);
      setTiers(res?.config?.incentiveTiers || []);
    } catch (err: any) {
      console.warn('Incentives load error:', err.message);
    } finally {
      setLoading(false);
    }
  }, [preset, month, customFrom, customTo]);

  useEffect(() => {
    void loadSummary();
  }, [loadSummary]);

  const shiftMonth = (delta: number) => {
    const [y, m] = month.split('-').map(Number);
    const d = new Date(Date.UTC(y, m - 1 + delta, 1));
    setMonth(d.toISOString().slice(0, 7));
  };

  const handleSaveConfig = async () => {
    setSavingConfig(true);
    try {
      await mobileApiRequest('/incentives/config', {
        method: 'PUT',
        body: JSON.stringify({
          incentiveTiers: tiers.map((t, idx) => ({
            id: t.id || `tier_${idx + 1}`,
            label: t.label || `Target ${formatINR(t.minSales)}`,
            minSales: Number(t.minSales || 0),
            rewardAmount: Number(t.rewardAmount || 0),
          })),
          incentiveMode: data?.config?.incentiveMode || 'HIGHEST_TIER',
        }),
      });
      setShowConfig(false);
      await loadSummary();
      Alert.alert('Saved', 'Incentive target slabs updated.');
    } catch (err: any) {
      Alert.alert('Error', err.message || 'Failed to save incentive rules');
    } finally {
      setSavingConfig(false);
    }
  };

  const handlePay = (staff: StaffIncentiveEntry) => {
    const amt = staff.balancePayable > 0 ? staff.balancePayable : staff.totalEarned;
    if (amt <= 0) {
      Alert.alert('No Balance', 'No incentive balance earned yet for this period.');
      return;
    }
    Alert.alert(
      'Pay Incentive',
      `Record Cash payout of ${formatINR(amt)} to ${staff.name}? (Also logs Salary/Advance Expense)`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Confirm Cash Payout',
          onPress: async () => {
            try {
              await mobileApiRequest('/incentives/payout', {
                method: 'POST',
                body: JSON.stringify({
                  salesmanId: staff.id,
                  month: data?.month || month,
                  tierReward: staff.tierReward,
                  itemReward: staff.itemReward,
                  totalAmount: amt,
                  netSalesSnapshot: staff.netSales,
                  invoiceCountSnapshot: staff.invoiceCount,
                  paidMode: 'CASH',
                  recordExpense: true,
                }),
              });
              await loadSummary();
              Alert.alert('Paid', `Recorded ${formatINR(amt)} payout for ${staff.name}.`);
            } catch (err: any) {
              Alert.alert('Failed', err.message || 'Could not record payout');
            }
          },
        },
      ],
    );
  };

  const mySummary: StaffIncentiveEntry | null = data?.mySummary || null;
  const staffList: StaffIncentiveEntry[] = data?.leaderboard || [];
  const totals = data?.totals;
  const periodLabel = data?.periodLabel || month;

  return (
    <View style={styles.container}>
      {/* Preset Bar */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.presetRow}
      >
        {(
          [
            { id: 'today', label: 'Today' },
            { id: '7d', label: '7 Days' },
            { id: '30d', label: '30 Days' },
            { id: 'month', label: 'Month' },
            { id: 'all', label: 'All Time' },
          ] as const
        ).map((p) => (
          <TouchableOpacity
            key={p.id}
            onPress={() => setPreset(p.id)}
            style={[styles.presetChip, preset === p.id && styles.presetChipActive]}
          >
            <Text style={[styles.presetText, preset === p.id && styles.presetTextActive]}>
              {p.label}
            </Text>
          </TouchableOpacity>
        ))}
        <TouchableOpacity
          onPress={() => setCalendarOpen(true)}
          style={[styles.presetChip, preset === 'custom' && styles.presetChipActive]}
        >
          <Text style={[styles.presetText, preset === 'custom' && styles.presetTextActive]}>
            {preset === 'custom' && customFrom ? `${customFrom}..${customTo}` : 'Custom'}
          </Text>
        </TouchableOpacity>
      </ScrollView>

      {/* Month Stepper + Rules Button */}
      <View style={styles.headerRow}>
        {preset === 'month' ? (
          <View style={styles.monthStepper}>
            <TouchableOpacity onPress={() => shiftMonth(-1)} style={styles.stepBtn}>
              <Ionicons name="chevron-back" size={16} color={colors.text} />
            </TouchableOpacity>
            <Text style={styles.monthText}>{month}</Text>
            <TouchableOpacity onPress={() => shiftMonth(1)} style={styles.stepBtn}>
              <Ionicons name="chevron-forward" size={16} color={colors.text} />
            </TouchableOpacity>
          </View>
        ) : (
          <Text style={styles.periodText}>{periodLabel}</Text>
        )}

        {canConfigure ? (
          <Button
            title={showConfig ? 'Close Rules' : 'Extra Slabs'}
            icon="options-outline"
            variant="secondary"
            size="sm"
            onPress={() => setShowConfig(!showConfig)}
            style={{ height: 32, paddingHorizontal: 10 }}
          />
        ) : null}
      </View>

      {canConfigure && showConfig ? (
        <Card style={styles.configCard}>
          <Text style={styles.configTitle}>Optional Extra Tiles Slabs</Text>
          <Text style={styles.configSub}>
            ₹500 per ₹1,00,000 Tiles sales is always active. Per-item incentives are set on Products.
          </Text>
          {tiers.map((t, idx) => (
            <View key={t.id || idx} style={styles.tierRow}>
              <TextInput
                style={[styles.tierInput, { flex: 1.2 }]}
                placeholder="Label"
                placeholderTextColor={colors.textTertiary}
                value={t.label}
                onChangeText={(val) => {
                  const next = [...tiers];
                  next[idx] = { ...next[idx], label: val };
                  setTiers(next);
                }}
              />
              <TextInput
                style={[styles.tierInput, { flex: 1 }]}
                placeholder="Min ₹"
                placeholderTextColor={colors.textTertiary}
                keyboardType="numeric"
                value={String(t.minSales || '')}
                onChangeText={(val) => {
                  const next = [...tiers];
                  next[idx] = { ...next[idx], minSales: Number(val || 0) };
                  setTiers(next);
                }}
              />
              <TextInput
                style={[styles.tierInput, { flex: 0.9 }]}
                placeholder="Bonus ₹"
                placeholderTextColor={colors.textTertiary}
                keyboardType="numeric"
                value={String(t.rewardAmount || '')}
                onChangeText={(val) => {
                  const next = [...tiers];
                  next[idx] = { ...next[idx], rewardAmount: Number(val || 0) };
                  setTiers(next);
                }}
              />
              <TouchableOpacity onPress={() => setTiers(tiers.filter((_, i) => i !== idx))}>
                <Ionicons name="trash-outline" size={18} color="#EF4444" />
              </TouchableOpacity>
            </View>
          ))}
          <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
            <Button
              title="+ Add Slab"
              variant="outline"
              size="sm"
              onPress={() =>
                setTiers([
                  ...tiers,
                  { id: `tier_${Date.now()}`, label: 'Extra Slab', minSales: 200000, rewardAmount: 500 },
                ])
              }
            />
            <Button
              title="Save Rules"
              variant="primary"
              size="sm"
              loading={savingConfig}
              onPress={handleSaveConfig}
            />
          </View>
        </Card>
      ) : null}

      {loading ? (
        <ActivityIndicator size="small" color={colors.primary} style={{ marginTop: 24 }} />
      ) : isSalesman ? (
        mySummary ? (
          <View style={{ gap: 10, paddingBottom: 24 }}>
            <View style={styles.kpiRow}>
              <Card style={styles.kpiCard}>
                <Text style={styles.kpiLabel}>Net Sales</Text>
                <Text style={styles.kpiVal}>{formatINR(mySummary.netSales)}</Text>
                <Text style={styles.kpiSub}>{mySummary.invoiceCount} bills</Text>
              </Card>
              <Card style={styles.kpiCard}>
                <Text style={styles.kpiLabel}>Tiles Net Sales</Text>
                <Text style={styles.kpiVal}>{formatINR(mySummary.tilesNetSales || 0)}</Text>
                <Text style={styles.kpiSub}>Slab: {formatINR(mySummary.tilesReward || 0)}</Text>
              </Card>
            </View>
            <Card style={[styles.kpiCard, { borderColor: 'rgba(16,185,129,0.35)' }]}>
              <Text style={styles.kpiLabel}>Total Incentive Earned ({periodLabel})</Text>
              <Text style={[styles.kpiVal, { color: '#10B981' }]}>{formatINR(mySummary.totalEarned)}</Text>
              <Text style={styles.kpiSub}>
                Tiles: {formatINR(mySummary.tierReward)} • Items: {formatINR(mySummary.itemReward)} • Paid: {formatINR(mySummary.paidAmount)}
              </Text>
            </Card>
            <Card style={styles.kpiCard}>
              <Text style={styles.kpiLabel}>Next ₹1,00,000 Tiles Slab (₹500)</Text>
              <Text style={styles.kpiSub}>
                {formatINR(mySummary.amountToNextTilesSlab ?? 100000)} more net Tiles sales needed
              </Text>
            </Card>
            {mySummary.itemBreakdown.map((it) => (
              <Card key={it.productId} style={styles.staffCard}>
                <View style={styles.staffTop}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.staffName}>{it.productName}</Text>
                    <Text style={styles.staffSub}>Net {it.netQty} {it.unit}</Text>
                  </View>
                  <Text style={[styles.staffEarned, { color: '#10B981' }]}>{formatINR(it.netIncentive)}</Text>
                </View>
              </Card>
            ))}
          </View>
        ) : (
          <Text style={styles.emptyText}>No sales recorded for {periodLabel}.</Text>
        )
      ) : (
        <View style={{ gap: 10, paddingBottom: 24 }}>
          {totals ? (
            <View style={styles.kpiRow}>
              <Card style={styles.kpiCard}>
                <Text style={styles.kpiLabel}>Total Earned ({periodLabel})</Text>
                <Text style={[styles.kpiVal, { color: '#10B981' }]}>{formatINR(totals.totalEarned)}</Text>
                <Text style={styles.kpiSub}>
                  Tiles: {formatINR(totals.totalTierReward)} • Items: {formatINR(totals.totalItemReward)}
                </Text>
              </Card>
              <Card style={styles.kpiCard}>
                <Text style={styles.kpiLabel}>Paid / Due</Text>
                <Text style={styles.kpiVal}>{formatINR(totals.totalPaid)}</Text>
                <Text style={styles.kpiSub}>Due: {formatINR(totals.totalPayable)}</Text>
              </Card>
            </View>
          ) : null}

          {staffList.length === 0 ? (
            <Text style={styles.emptyText}>No sales activity found for {periodLabel}.</Text>
          ) : (
            staffList.map((s) => (
              <Card key={s.id} style={styles.staffCard}>
                <View style={styles.staffTop}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.staffName}>
                      {s.name} ({s.role})
                    </Text>
                    <Text style={styles.staffSub}>
                      {s.invoiceCount} bills • Net {formatINR(s.netSales)} (Tiles: {formatINR(s.tilesNetSales || 0)})
                    </Text>
                    <Text style={styles.staffSub}>
                      Tiles Slab: {formatINR(s.tierReward)} • Items: {formatINR(s.itemReward)} • Paid: {formatINR(s.paidAmount)}
                    </Text>
                  </View>
                  <View style={{ alignItems: 'flex-end', gap: 4 }}>
                    <Text style={styles.staffEarned}>{formatINR(s.totalEarned)}</Text>
                    {canPayout ? (
                      <TouchableOpacity onPress={() => handlePay(s)} style={styles.payBtn}>
                        <Text style={styles.payBtnText}>
                          {s.balancePayable > 0 ? `Pay ${formatINR(s.balancePayable)}` : 'Bonus'}
                        </Text>
                      </TouchableOpacity>
                    ) : null}
                  </View>
                </View>
              </Card>
            ))
          )}
        </View>
      )}

      <CalendarModal
        visible={calendarOpen}
        onClose={() => setCalendarOpen(false)}
        initialFrom={customFrom || new Date(Date.now() + 330 * 60 * 1000).toISOString().slice(0, 10)}
        initialTo={customTo || new Date(Date.now() + 330 * 60 * 1000).toISOString().slice(0, 10)}
        onApply={(from, to) => {
          setCustomFrom(from);
          setCustomTo(to);
          setPreset('custom');
        }}
        title="Select Incentives Date Range"
        mode="range"
      />
    </View>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    container: { flex: 1 },
    presetRow: { flexDirection: 'row', gap: 6, marginBottom: 10 },
    presetChip: {
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: 10,
      backgroundColor: colors.cardElevated,
      borderWidth: 1,
      borderColor: colors.border,
    },
    presetChipActive: {
      backgroundColor: colors.primary,
      borderColor: colors.primary,
    },
    presetText: { fontSize: 12, fontWeight: '700', color: colors.textSecondary },
    presetTextActive: { color: colors.primaryForeground },
    headerRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginBottom: 12,
    },
    monthStepper: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      backgroundColor: colors.cardElevated,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: colors.border,
      paddingHorizontal: 8,
      paddingVertical: 4,
    },
    stepBtn: { padding: 4 },
    monthText: { fontSize: 13, fontWeight: '800', color: colors.text },
    periodText: { fontSize: 12, fontWeight: '700', color: colors.textSecondary },
    configCard: { padding: 12, marginBottom: 12, gap: 8 },
    configTitle: { fontSize: 13, fontWeight: '800', color: colors.text },
    configSub: { fontSize: 11, color: colors.textSecondary },
    tierRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4 },
    tierInput: {
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 8,
      paddingHorizontal: 8,
      paddingVertical: 6,
      fontSize: 12,
      color: colors.text,
      backgroundColor: colors.background,
    },
    kpiRow: { flexDirection: 'row', gap: 10 },
    kpiCard: { flex: 1, padding: 12 },
    kpiLabel: { fontSize: 11, fontWeight: '700', color: colors.textSecondary },
    kpiVal: { fontSize: 18, fontWeight: '900', color: colors.text, marginTop: 4 },
    kpiSub: { fontSize: 11, color: colors.textSecondary, marginTop: 2 },
    staffCard: { padding: 12 },
    staffTop: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    staffName: { fontSize: 13, fontWeight: '800', color: colors.text },
    staffSub: { fontSize: 11, color: colors.textSecondary, marginTop: 2 },
    staffEarned: { fontSize: 14, fontWeight: '900', color: '#10B981' },
    payBtn: {
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: 8,
      backgroundColor: colors.primary,
    },
    payBtnText: { fontSize: 11, fontWeight: '700', color: colors.primaryForeground },
    emptyText: { textAlign: 'center', color: colors.textSecondary, marginTop: 24, fontSize: 12 },
  });
