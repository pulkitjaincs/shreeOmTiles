import React, { useState, useEffect } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, Alert } from 'react-native';
import { BottomSheetModal } from '@/components/ui/BottomSheetModal';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Colors, ThemeColors } from '@/constants/theme';
import { useTheme, useThemedStyles } from '@/lib/theme-context';
import { useAuth } from '@/lib/auth-context';
import { mobileApiRequest } from '@/lib/api';
import { Product } from './types';

interface AddProductModalProps {
  visible: boolean;
  onClose: () => void;
  onSuccess: () => void;
  product?: Product | null;
  warehouses?: { id: string; name: string }[];
}

export function AddProductModal({
  visible,
  onClose,
  onSuccess,
  product,
  warehouses = [],
}: AddProductModalProps) {
  const { user } = useAuth();
  const canSetMinPrice = user?.role === 'OWNER' || user?.role === 'ADMIN';
  const { colors, isDark } = useTheme();
  const styles = useThemedStyles(createStyles);
  const [prodName, setProdName] = useState('');
  const [prodCategory, setProdCategory] = useState('');
  const [prodUnit, setProdUnit] = useState('box');
  const [prodHsn, setProdHsn] = useState('');
  const [prodSize, setProdSize] = useState('');
  const [prodFinish, setProdFinish] = useState('');
  const [sellingPrice, setSellingPrice] = useState('');
  const [purchasePrice, setPurchasePrice] = useState('');
  const [incentivePerUnit, setIncentivePerUnit] = useState('');
  const [minPrice, setMinPrice] = useState('');
  const [initialQuantity, setInitialQuantity] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (visible) {
      if (product) {
        setProdName(product.name);
        setProdCategory(product.category);
        setProdUnit(product.unit || 'box');
        setProdHsn(product.hsnCode || '');
        const attrs = product.attributes || {};
        setProdSize(String(attrs.size || ''));
        setProdFinish(String(attrs.finish || ''));
        setSellingPrice(attrs.price == null ? '' : String(attrs.price));
        setPurchasePrice(attrs.purchasePrice == null ? '' : String(attrs.purchasePrice));
        setIncentivePerUnit((product as any).incentivePerUnit == null ? '' : String((product as any).incentivePerUnit));
        setMinPrice(attrs.minPrice == null ? '' : String(attrs.minPrice));
        setInitialQuantity('');
      } else {
        setProdName('');
        setProdCategory('');
        setProdUnit('box');
        setProdHsn('');
        setProdSize('');
        setProdFinish('');
        setSellingPrice('');
        setPurchasePrice('');
        setIncentivePerUnit('');
        setMinPrice('');
        setInitialQuantity('');
      }
    }
  }, [visible, product]);

  const handleSave = async () => {
    if (submitting) return;
    if (!prodName.trim() || !prodCategory.trim()) {
      Alert.alert('Required Fields', 'Product name and category are required');
      return;
    }
    if (initialQuantity.trim() && (!Number.isInteger(Number(initialQuantity)) || Number(initialQuantity) < 0)) {
      Alert.alert('Invalid Opening Stock', 'Enter a whole quantity of zero or more.');
      return;
    }

    setSubmitting(true);
    try {
      if (product) {
        await mobileApiRequest(`/products/${product.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            name: prodName.trim(),
            category: prodCategory.trim(),
            unit: prodUnit,
            hsnCode: prodHsn.trim() || undefined,
            incentivePerUnit: incentivePerUnit.trim() ? Number(incentivePerUnit) : 0,
            ...(canSetMinPrice ? { minPrice: minPrice.trim() ? Number(minPrice) : null } : {}),
            attributes: {
              ...(product.attributes || {}),
              size: prodSize.trim(),
              finish: prodFinish.trim(),
              price: sellingPrice.trim() ? Number(sellingPrice) : undefined,
              purchasePrice: purchasePrice.trim() ? Number(purchasePrice) : undefined,
            },
          }),
        });
        Alert.alert('Success', 'Product updated successfully!');
      } else {
        await mobileApiRequest('/products', {
          method: 'POST',
          body: JSON.stringify({
            name: prodName.trim(),
            category: prodCategory.trim(),
            unit: prodUnit,
            hsnCode: prodHsn.trim() || undefined,
            price: sellingPrice.trim() ? Number(sellingPrice) : undefined,
            incentivePerUnit: incentivePerUnit.trim() ? Number(incentivePerUnit) : 0,
            ...(canSetMinPrice && minPrice.trim() ? { minPrice: Number(minPrice) } : {}),
            attributes: {
              size: prodSize.trim(),
              finish: prodFinish.trim(),
              price: sellingPrice.trim() ? Number(sellingPrice) : undefined,
              purchasePrice: purchasePrice.trim() ? Number(purchasePrice) : undefined,
            },
            initialQuantity: initialQuantity.trim() ? Number(initialQuantity) : undefined,
          }),
        });
        Alert.alert('Success', 'New product added to catalog!');
      }

      onClose();
      onSuccess();
    } catch (err: any) {
      Alert.alert('Save Failed', err.message || 'Could not save product');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <BottomSheetModal
      visible={visible}
      onClose={onClose}
      title={product ? 'Edit Catalog Product' : 'Add New Product'}
      subtitle="Configure tile size, category, and standard units"
    >
      <View>
        <Input
          label="Product Name"
          placeholder="e.g. 600x1200 Glossy Glazed Vitrified Tiles"
          value={prodName}
          onChangeText={setProdName}
        />

        <Input
          label="Category"
          placeholder="e.g. GVT Tiles, Wall Tiles, Sanitaryware"
          value={prodCategory}
          onChangeText={setProdCategory}
        />

        <Input label="Size (Optional)" placeholder="e.g. 600x1200 mm" value={prodSize} onChangeText={setProdSize} />
        <Input label="Finish (Optional)" placeholder="e.g. Glossy" value={prodFinish} onChangeText={setProdFinish} />
        <Input label="Selling Price (₹)" placeholder="0" value={sellingPrice} onChangeText={setSellingPrice} keyboardType="numeric" />
        <Input label="Purchase Price (₹)" placeholder="0" value={purchasePrice} onChangeText={setPurchasePrice} keyboardType="numeric" />

        {!product && (
          <Input label="Initial Inward Quantity" placeholder="0" value={initialQuantity} onChangeText={setInitialQuantity} keyboardType="numeric" />
        )}

        <Text style={styles.fieldLabel}>Unit of Measure</Text>
        <View style={styles.unitRow}>
          {['box', 'sqft', 'piece', 'set'].map((u) => (
            <TouchableOpacity
              key={u}
              onPress={() => setProdUnit(u)}
              style={[styles.taxChip, prodUnit === u && styles.taxChipActive]}
            >
              <Text style={[styles.taxChipText, prodUnit === u && styles.taxChipTextActive]}>
                {u}
              </Text>
            </TouchableOpacity>
          ))}
        </View>

        <Input
          label="HSN Code (Optional)"
          placeholder="e.g. 6907"
          value={prodHsn}
          onChangeText={setProdHsn}
          keyboardType="numeric"
        />

        <Input
          label={`Salesman Incentive (₹ / ${prodUnit})`}
          placeholder="0"
          value={incentivePerUnit}
          onChangeText={setIncentivePerUnit}
          keyboardType="numeric"
        />

        {canSetMinPrice ? (
          <Input
            label={`Minimum Selling Price (₹ / ${prodUnit}) — Optional`}
            placeholder="No floor price"
            value={minPrice}
            onChangeText={setMinPrice}
            keyboardType="numeric"
          />
        ) : null}

        <Button
          title={submitting ? 'Saving...' : product ? 'Update Product' : 'Create Product'}
          onPress={handleSave}
          loading={submitting}
          variant="primary"
          size="lg"
          style={{ marginTop: 12 }}
        />
      </View>
    </BottomSheetModal>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    fieldLabel: {
      fontSize: 12,
      fontWeight: '700',
      color: colors.textSecondary,
      marginBottom: 4,
      marginTop: 8,
      textTransform: 'uppercase',
    },
    unitRow: {
      flexDirection: 'row',
      gap: 8,
      marginBottom: 12,
      marginTop: 4,
    },
    taxChip: {
      flex: 1,
      paddingVertical: 9,
      borderRadius: 8,
      backgroundColor: colors.card,
      borderWidth: 1,
      borderColor: colors.border,
      alignItems: 'center',
    },
    taxChipActive: {
      backgroundColor: colors.text,
      borderColor: colors.text,
    },
    taxChipText: {
      fontSize: 12,
      color: colors.textSecondary,
      fontWeight: '700',
      textTransform: 'capitalize',
    },
    taxChipTextActive: {
      color: colors.background,
      fontWeight: '800',
    },
  });
